package com.reqo.execution;

import com.reqo.common.error.NotFoundException;
import com.reqo.common.security.CredentialNames;
import com.reqo.project.ProjectService;
import com.reqo.request.RequestDefinition;
import com.reqo.request.RequestResponse;
import com.reqo.request.RequestService;
import com.reqo.common.variables.DynamicValues;
import com.reqo.mock.MockService;
import com.reqo.request.send.CookieJars;
import com.reqo.request.send.SendContext;
import com.reqo.request.send.SendResult;
import com.reqo.request.send.SendService;
import com.reqo.workflow.WorkflowResponse;
import com.reqo.workflow.WorkflowService;
import java.net.CookieHandler;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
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
    private final MockService mocks;
    private final JsonMapper json;
    private final Clock clock;
    private final TransactionTemplate transaction;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Map<String, Live> live = new ConcurrentHashMap<>();

    /** A run that is going on. */
    private static final class Live {
        final RunResponse start;
        /** How many iterations the run has; 1 for a plain run. */
        final int total;
        /** Whether it runs over data or repeats, so that it reports iterations. */
        final boolean iterating;
        final List<Iteration> done = new CopyOnWriteArrayList<>();
        volatile WorkflowEngine engine;
        volatile WorkflowEngine.Progress progress = new WorkflowEngine.Progress(List.of(), Map.of());
        volatile int number = 1;
        volatile Map<String, String> row = Map.of();
        volatile boolean stopped;

        Live(RunResponse start, int total, boolean iterating) {
            this.start = start;
            this.total = total;
            this.iterating = iterating;
        }

        void stop() {
            stopped = true;
            WorkflowEngine current = engine;
            if (current != null) {
                current.stop();
            }
        }
    }


    RunService(WorkflowRunRepository runs, WorkflowService workflows, ProjectService projects,
            RequestService requests, SendService sender, MockService mocks, JsonMapper json, Clock clock,
            TransactionTemplate transaction) {
        this.mocks = mocks;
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
        RunInput options = input == null ? new RunInput(null) : input;
        String environmentId = options.environmentId();
        if (options.resetMocks()) {
            mocks.resetRunning(workflow.projectId());
        }
        List<Map<String, String>> rows;
        try {
            rows = RunData.parse(options.data());
        } catch (RunData.Invalid e) {
            throw invalid("INVALID_DATA", e.getMessage());
        }
        int total = rows.isEmpty() ? (options.iterations() == null ? 1 : options.iterations()) : rows.size();
        boolean iterating = !rows.isEmpty() || total > 1;
        Function<String, String> environment = sender.lookup(environmentId);
        Set<String> environmentSecrets = sender.secretNames(environmentId);
        Instant now = clock.instant();
        WorkflowRun run = transaction.execute(status -> {
            WorkflowRun created = runs.save(new WorkflowRun(workflow.id(), workflow.projectId(), workflow.name(),
                    environmentId, workflow.nodes().size() * total, now));
            List<Instant> oldestKept = runs.findTimes(PageRequest.of(MAX_RUNS - 1, 1));
            if (!oldestKept.isEmpty()) {
                runs.deleteStartedBefore(oldestKept.getFirst());
            }
            return created;
        });
        RunResponse start = new RunResponse(run.getId(), workflow.id(), workflow.projectId(), workflow.name(),
                environmentId, RunStatus.RUNNING, null, List.of(), Map.of(), List.of(), now, null);
        Live state = new Live(start, total, iterating);
        // One sequence of made-up values for the whole run, so a seed repeats all of it.
        WorkflowEngine.Options engineOptions = new WorkflowEngine.Options(options.keepGoing(),
                options.seed() == null ? DynamicValues.unseeded() : DynamicValues.seeded(options.seed(), clock));
        Function<Map<String, String>, WorkflowEngine> engines = row -> {
            CookieHandler cookies = CookieJars.newJar(); // shared by the steps of one iteration only
            Function<String, String> variables = row.isEmpty() ? environment
                    : name -> row.containsKey(name) ? row.get(name) : environment.apply(name);
            return new WorkflowEngine(workflow.nodes(), workflow.edges(), new WorkflowEngine.Services() {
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
                            sendId(run.getId()), stopped, cookies));
                }
            }, variables, clock, progress -> state.progress = progress, engineOptions);
        };
        state.engine = engines.apply(rows.isEmpty() ? Map.of() : rows.getFirst());
        state.row = rows.isEmpty() ? Map.of() : rows.getFirst();
        live.put(run.getId(), state);
        executor.execute(() -> execute(run.getId(), state, rows, engines));
        return start;
    }

    /** What a run ended with, over all its iterations. */
    private record End(RunStatus status, String message, List<StepResult> steps, Map<String, String> variables,
            List<Iteration> iterations) {}

    private void execute(String runId, Live state, List<Map<String, String>> rows,
            Function<Map<String, String>, WorkflowEngine> engines) {
        End end;
        try {
            end = state.iterating ? iterate(state, rows, engines) : once(state.engine.run());
        } catch (RuntimeException e) {
            log.error("Workflow run {} failed unexpectedly", runId, e);
            end = new End(RunStatus.FAILED, "Something went wrong. See the backend log.",
                    state.progress.steps().stream().map(step -> step.status() == StepResult.Status.RUNNING
                            ? step.failed("Something went wrong.") : step).toList(),
                    state.progress.variables(), List.copyOf(state.done));
        }
        End result = end;
        List<StepResult> all = result.iterations().isEmpty() ? result.steps()
                : result.iterations().stream().flatMap(iteration -> iteration.steps().stream()).toList();
        try {
            transaction.executeWithoutResult(status -> runs.findById(runId).ifPresent(run -> run.finish(result.status(),
                    result.message(), json.writeValueAsString(new StoredRun(result.steps(), result.variables(),
                            result.iterations())),
                    count(all, StepResult.Status.PASSED), count(all, StepResult.Status.FAILED), clock.instant())));
        } catch (RuntimeException e) {
            log.error("Could not store workflow run {}", runId, e);
        } finally {
            live.remove(runId);
        }
    }

    private static End once(WorkflowEngine.Outcome outcome) {
        return new End(outcome.status(), outcome.message(), outcome.steps(), outcome.variables(), List.of());
    }

    /** Failed iterations keep their response bodies, up to this many. */
    private static final int MAX_DETAILED_FAILURES = 20;

    /**
     * Runs every iteration, even after one fails, unless the run is stopped. The run shows the steps of the first
     * failed iteration, or of the last one.
     */
    private End iterate(Live state, List<Map<String, String>> rows, Function<Map<String, String>, WorkflowEngine> engines) {
        int detailedFailures = 0;
        for (int number = 1; number <= state.total; number++) {
            Map<String, String> row = rows.isEmpty() ? Map.of() : rows.get(number - 1);
            if (number > 1) {
                state.progress = new WorkflowEngine.Progress(List.of(), Map.of());
                state.row = row;
                state.number = number;
                state.engine = engines.apply(row);
            }
            if (state.stopped) {
                state.engine.stop();
            }
            WorkflowEngine.Outcome outcome = state.engine.run();
            boolean detailed = outcome.status() == RunStatus.FAILED && detailedFailures++ < MAX_DETAILED_FAILURES;
            if (!state.done.isEmpty() && state.done.getLast().status() == RunStatus.PASSED) {
                Iteration last = state.done.removeLast();
                state.done.add(new Iteration(last.number(), last.status(), last.message(), last.data(),
                        slim(last.steps()), last.variables()));
            }
            state.done.add(new Iteration(number, outcome.status(), outcome.message(), row,
                    detailed || outcome.status() != RunStatus.FAILED ? outcome.steps() : slim(outcome.steps()),
                    outcome.variables()));
            if (outcome.status() == RunStatus.CANCELLED) {
                break;
            }
        }
        List<Iteration> iterations = List.copyOf(state.done);
        Iteration shown = iterations.stream().filter(iteration -> iteration.status() == RunStatus.FAILED).findFirst()
                .orElse(iterations.getLast());
        long failed = iterations.stream().filter(iteration -> iteration.status() == RunStatus.FAILED).count();
        RunStatus status = iterations.getLast().status() == RunStatus.CANCELLED ? RunStatus.CANCELLED
                : failed > 0 ? RunStatus.FAILED : RunStatus.PASSED;
        String message = switch (status) {
            case CANCELLED -> "Stopped in iteration " + iterations.getLast().number() + " of " + state.total + ".";
            case FAILED -> failed + " of " + state.total + (state.total == 1 ? " iteration" : " iterations")
                    + " failed. The first, " + shown.number() + ": " + shown.message();
            default -> null;
        };
        return new End(status, message, shown.steps(), shown.variables(), iterations);
    }

    /** The steps without response bodies, which are most of their size. */
    private static List<StepResult> slim(List<StepResult> steps) {
        return steps.stream().map(step -> step.response() == null || step.response().body() == null ? step
                : new StepResult(step.nodeId(), step.name(), step.type(), step.status(), step.message(),
                        step.startedAt(), step.durationMs(), step.branch(), step.request(),
                        new SendResult.Response(step.response().status(), step.response().reason(),
                                step.response().headers(), step.response().contentType(), null, true,
                                step.response().sizeBytes(), step.response().durationMs()),
                        step.variables(), step.checks())).toList();
    }

    public List<RunSummary> list(String projectId) {
        projects.get(projectId);
        return runs.findSummaries(projectId).stream().map(summary -> {
            Live state = live.get(summary.id());
            if (state == null) {
                return summary;
            }
            List<StepResult> steps = new ArrayList<>(state.progress.steps());
            state.done.forEach(iteration -> steps.addAll(iteration.steps()));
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
            List<Iteration> iterations = new ArrayList<>(state.done);
            if (state.iterating && iterations.size() < state.number) {
                iterations.add(new Iteration(state.number, RunStatus.RUNNING, null, state.row, List.of(), Map.of()));
            }
            return new RunResponse(start.id(), start.workflowId(), start.projectId(), start.workflowName(),
                    start.environmentId(), RunStatus.RUNNING, null, progress.steps(), progress.variables(),
                    List.copyOf(iterations), start.startedAt(), null);
        }
        WorkflowRun run = find(id);
        StoredRun stored = run.getStatus() == RunStatus.RUNNING || run.getSteps().equals("{}")
                ? new StoredRun(List.of(), Map.of(), List.of()) : json.readValue(run.getSteps(), StoredRun.class);
        return new RunResponse(run.getId(), run.getWorkflowId(), run.getProjectId(), run.getWorkflowName(),
                run.getEnvironmentId(), run.getStatus(), run.getMessage(),
                stored.steps() == null ? List.of() : stored.steps(),
                stored.variables() == null ? Map.of() : stored.variables(),
                stored.iterations() == null ? List.of() : stored.iterations(), run.getCreatedAt(), run.getFinishedAt());
    }

    RunReports.Report report(String id, RunReports.Format format) {
        RunResponse run = get(id);
        if (run.status() == RunStatus.RUNNING) {
            throw problem("RUN_GOING_ON", "Wait for the run to end.");
        }
        return RunReports.of(run, format);
    }

    /** Names the request that a run is sending. It sends one at a time. */
    private static String sendId(String runId) {
        return "run-" + runId;
    }

    /** Stops a run at once, also while it sends a request. One that has ended is left as it is. */
    public void cancel(String id) {
        Live state = live.get(id);
        if (state != null) {
            state.stop();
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

    private static ErrorResponseException invalid(String code, String message) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, message);
        problem.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.BAD_REQUEST, problem, null);
    }

    private static ErrorResponseException problem(String code, String message) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, message);
        problem.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, problem, null);
    }
}
