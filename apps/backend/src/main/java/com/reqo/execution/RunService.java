package com.reqo.execution;

import com.reqo.common.error.NotFoundException;
import com.reqo.common.security.CredentialNames;
import com.reqo.project.ProjectService;
import com.reqo.request.RequestDefinition;
import com.reqo.request.RequestResponse;
import com.reqo.request.RequestService;
import com.reqo.request.send.SendContext;
import com.reqo.request.send.SendResult;
import com.reqo.request.send.SendService;
import com.reqo.workflow.WorkflowResponse;
import com.reqo.workflow.WorkflowService;
import java.time.Clock;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/**
 * Starts runs of workflows in the background and keeps them. A run that is going on is read from memory, and stored
 * when it ends. Not transactional as a whole: no transaction stays open while a step waits for a server.
 */
@Service
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);

    /** The number of runs kept. Older ones are deleted. */
    static final int MAX_RUNS = 500;

    private final WorkflowRunRepository runs;
    private final WorkflowService workflows;
    private final ProjectService projects;
    private final RequestService requests;
    private final SendService sender;
    private final JsonMapper json;
    private final Clock clock;
    private final TransactionTemplate transaction;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Map<String, Live> live = new ConcurrentHashMap<>();

    /** A run that is going on. */
    private static final class Live {
        final WorkflowEngine engine;
        final RunResponse start;
        volatile WorkflowEngine.Progress progress = new WorkflowEngine.Progress(List.of(), Map.of());

        Live(WorkflowEngine engine, RunResponse start) {
            this.engine = engine;
            this.start = start;
        }
    }

    RunService(WorkflowRunRepository runs, WorkflowService workflows, ProjectService projects,
            RequestService requests, SendService sender, JsonMapper json, Clock clock,
            TransactionTemplate transaction) {
        this.runs = runs;
        this.workflows = workflows;
        this.projects = projects;
        this.requests = requests;
        this.sender = sender;
        this.json = json;
        this.clock = clock;
        this.transaction = transaction;
    }

    /** Runs that were going on when Reqo closed cannot go on. */
    @EventListener(ApplicationReadyEvent.class)
    void markInterrupted() {
        Integer count = transaction.execute(status -> runs.interruptRunning("Reqo closed while it ran.", clock.instant()));
        if (count != null && count > 0) {
            log.info("Marked {} unfinished workflow runs as interrupted", count);
        }
    }

    public RunResponse start(String workflowId, RunInput input) {
        WorkflowResponse workflow = workflows.get(workflowId);
        if (workflow.nodes().isEmpty()) {
            throw problem("WORKFLOW_EMPTY", "Add a step to the workflow first.");
        }
        if (!workflow.problems().isEmpty()) {
            int count = workflow.problems().size();
            throw problem("WORKFLOW_NOT_READY", count == 1 ? "Fix the problem in the workflow first."
                    : "Fix the " + count + " problems in the workflow first.");
        }
        String environmentId = input == null ? null : input.environmentId();
        Function<String, String> environment = sender.lookup(environmentId);
        Set<String> environmentSecrets = sender.secretNames(environmentId);
        Instant now = clock.instant();
        WorkflowRun run = transaction.execute(status -> {
            WorkflowRun created = runs.save(new WorkflowRun(workflow.id(), workflow.projectId(), workflow.name(),
                    environmentId, workflow.nodes().size(), now));
            List<Instant> oldestKept = runs.findTimes(PageRequest.of(MAX_RUNS - 1, 1));
            if (!oldestKept.isEmpty()) {
                runs.deleteStartedBefore(oldestKept.getFirst());
            }
            return created;
        });
        RunResponse start = new RunResponse(run.getId(), workflow.id(), workflow.projectId(), workflow.name(),
                environmentId, RunStatus.RUNNING, null, List.of(), Map.of(), now, null);
        Live[] holder = new Live[1];
        WorkflowEngine engine = new WorkflowEngine(workflow.nodes(), workflow.edges(), new WorkflowEngine.Services() {
            @Override
            public RequestResponse request(String requestId) {
                return requests.get(requestId);
            }

            @Override
            public SendResult send(RequestDefinition definition, Function<String, String> lookup,
                    Set<String> runtime, BooleanSupplier stopped) {
                Set<String> secrets = new HashSet<>(environmentSecrets);
                runtime.stream().filter(CredentialNames::matches).forEach(secrets::add);
                return sender.send(definition, new SendContext(lookup, runtime::contains, secrets,
                        sendId(run.getId()), stopped));
            }
        }, environment, clock, progress -> holder[0].progress = progress);
        holder[0] = new Live(engine, start);
        live.put(run.getId(), holder[0]);
        executor.execute(() -> execute(run.getId(), holder[0]));
        return start;
    }

    private void execute(String runId, Live state) {
        WorkflowEngine.Outcome outcome;
        try {
            outcome = state.engine.run();
        } catch (RuntimeException e) {
            log.error("Workflow run {} failed unexpectedly", runId, e);
            outcome = new WorkflowEngine.Outcome(RunStatus.FAILED, "Something went wrong. See the backend log.",
                    state.progress.steps().stream().map(step -> step.status() == StepResult.Status.RUNNING
                            ? step.failed("Something went wrong.") : step).toList(), state.progress.variables());
        }
        WorkflowEngine.Outcome end = outcome;
        try {
            transaction.executeWithoutResult(status -> runs.findById(runId).ifPresent(run -> run.finish(end.status(),
                    end.message(), json.writeValueAsString(new StoredRun(end.steps(), end.variables())),
                    count(end.steps(), StepResult.Status.PASSED), count(end.steps(), StepResult.Status.FAILED),
                    clock.instant())));
        } catch (RuntimeException e) {
            log.error("Could not store workflow run {}", runId, e);
        } finally {
            live.remove(runId);
        }
    }

    public List<RunSummary> list(String projectId) {
        projects.get(projectId);
        return runs.findSummaries(projectId).stream().map(summary -> {
            Live state = live.get(summary.id());
            if (state == null) {
                return summary;
            }
            List<StepResult> steps = state.progress.steps();
            return new RunSummary(summary.id(), summary.workflowId(), summary.workflowName(),
                    summary.environmentId(), RunStatus.RUNNING, null, summary.stepsTotal(),
                    count(steps, StepResult.Status.PASSED), count(steps, StepResult.Status.FAILED),
                    summary.startedAt(), null);
        }).toList();
    }

    public RunResponse get(String id) {
        Live state = live.get(id);
        if (state != null) {
            RunResponse start = state.start;
            WorkflowEngine.Progress progress = state.progress;
            return new RunResponse(start.id(), start.workflowId(), start.projectId(), start.workflowName(),
                    start.environmentId(), RunStatus.RUNNING, null, progress.steps(), progress.variables(),
                    start.startedAt(), null);
        }
        WorkflowRun run = find(id);
        StoredRun stored = run.getStatus() == RunStatus.RUNNING || run.getSteps().equals("{}")
                ? new StoredRun(List.of(), Map.of()) : json.readValue(run.getSteps(), StoredRun.class);
        return new RunResponse(run.getId(), run.getWorkflowId(), run.getProjectId(), run.getWorkflowName(),
                run.getEnvironmentId(), run.getStatus(), run.getMessage(),
                stored.steps() == null ? List.of() : stored.steps(),
                stored.variables() == null ? Map.of() : stored.variables(), run.getCreatedAt(), run.getFinishedAt());
    }

    /** Names the request that a run is sending. It sends one at a time. */
    private static String sendId(String runId) {
        return "run-" + runId;
    }

    /** Stops a run at once, also while it sends a request. One that has ended is left as it is. */
    public void cancel(String id) {
        Live state = live.get(id);
        if (state != null) {
            state.engine.stop();
            sender.cancel(sendId(id));
        } else {
            find(id);
        }
    }

    public void delete(String id) {
        if (live.containsKey(id)) {
            throw problem("RUN_GOING_ON", "Stop the run first.");
        }
        transaction.executeWithoutResult(status -> runs.delete(find(id)));
    }

    /** Deletes the runs of a project that have ended. */
    public void clear(String projectId) {
        projects.get(projectId);
        transaction.executeWithoutResult(status -> runs.deleteFinished(projectId));
    }

    private WorkflowRun find(String id) {
        return runs.findById(id).orElseThrow(() -> new NotFoundException("Run", id));
    }

    private static int count(List<StepResult> steps, StepResult.Status status) {
        return (int) steps.stream().filter(step -> step.status() == status).count();
    }

    private static ErrorResponseException problem(String code, String message) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, message);
        problem.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, problem, null);
    }
}
