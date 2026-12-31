package com.reqo.execution;

import static com.reqo.check.ResponseChecks.compare;
import static com.reqo.check.ResponseChecks.read;
import static com.reqo.check.ResponseChecks.where;
import static com.reqo.check.ResponseChecks.words;

import com.reqo.check.CheckResult;
import com.reqo.check.Operator;
import com.reqo.check.ResponseChecks;
import com.reqo.common.error.NotFoundException;
import com.reqo.common.security.SecretUnreadableException;
import com.reqo.common.variables.CircularVariableException;
import com.reqo.common.variables.DynamicValues;
import com.reqo.common.variables.VariableInterpolator;
import com.reqo.execution.StepResult.Status;
import com.reqo.request.RequestDefinition;
import com.reqo.request.RequestResponse;
import com.reqo.request.send.SendResult;
import com.reqo.request.send.SendResult.Response;
import com.reqo.workflow.EdgeDto;
import com.reqo.workflow.EdgeDto.Branch;
import com.reqo.workflow.NodeConfig;
import com.reqo.workflow.NodeDto;
import com.reqo.workflow.WorkflowGraph;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * Runs the steps of a workflow one at a time, each after the steps it is connected to. A step runs when at least one
 * connection into it is taken: its step ran, and a condition's branch matches. Otherwise it is skipped. The first step
 * that fails ends the run, unless the run keeps going: then the steps after it are skipped and the others run.
 */
class WorkflowEngine {

    /** Longer bodies are cut short in what a run keeps. */
    static final int MAX_BODY_CHARS = 256_000;

    /** What the engine needs from the rest of Reqo. */
    interface Services {
        RequestResponse request(String requestId);

        /** @param runtime the variables that steps set, which hold data and are not searched for {{names}} */
        SendResult send(RequestDefinition definition, Function<String, String> lookup, Set<String> runtime,
                BooleanSupplier stopped);
    }

    /** Thrown when a run is stopped. */
    static class Stopped extends RuntimeException {
        Stopped() {
            super("Stopped", null, false, false);
        }
    }

    /**
     * How a run goes.
     *
     * @param keepGoing whether a failed step leaves the steps that do not depend on it to run
     * @param dynamic   the made-up values of {{$name}}, seeded or not
     */
    record Options(boolean keepGoing, DynamicValues dynamic) {
        static final Options DEFAULT = new Options(false, DynamicValues.unseeded());
    }

    /** The end of a run. */
    record Outcome(RunStatus status, String message, List<StepResult> steps, Map<String, String> variables) {}

    private final List<NodeDto> nodes;
    private final List<EdgeDto> edges;
    private final Services services;
    private final Function<String, String> environment;
    private final Clock clock;
    private final Consumer<Progress> progress;

    private final Map<String, String> variables = new LinkedHashMap<>();
    private final List<StepResult> steps = new ArrayList<>();
    private final Map<String, Boolean> ran = new HashMap<>();
    private final Map<String, Branch> branches = new HashMap<>();
    /** The responses so far, in the order they came. */
    private final LinkedHashMap<String, Response> responses = new LinkedHashMap<>();
    private final Options options;
    private final Set<String> failed = new HashSet<>();
    private String firstFailure;
    private volatile boolean stopped;

    /** The steps so far, and the variables, after each change. */
    record Progress(List<StepResult> steps, Map<String, String> variables) {}

    WorkflowEngine(List<NodeDto> nodes, List<EdgeDto> edges, Services services, Function<String, String> environment,
            Clock clock, Consumer<Progress> progress, Options options) {
        this.options = options;
        this.nodes = nodes;
        this.edges = edges;
        this.services = services;
        this.environment = environment;
        this.clock = clock;
        this.progress = progress;
    }

    /** Asks the run to end. A step that waits ends at once; the caller cancels a request
     * that is being sent. */
    void stop() {
        stopped = true;
    }

    Outcome run() {
        WorkflowGraph graph = new WorkflowGraph(nodes, edges);
        for (NodeDto node : order()) {
            if (stopped) {
                return end(RunStatus.CANCELLED, "Stopped before “" + label(node) + "”.");
            }
            if (!taken(node)) {
                ran.put(node.id(), false);
                add(StepResult.skipped(node.id(), node.name(), type(node), skipReason(node)));
                continue;
            }
            Instant started = clock.instant();
            add(StepResult.running(node.id(), node.name(), type(node), started));
            StepResult result;
            try {
                result = runStep(node, graph, started);
            } catch (Stopped e) {
                replaceLast(finished(node, started, Status.FAILED, "Stopped while it ran."));
                return end(RunStatus.CANCELLED, "Stopped during “" + label(node) + "”.");
            } catch (StepFailure e) {
                replaceLast(e.result != null ? e.result : finished(node, started, Status.FAILED, e.getMessage()));
                String message = "“" + label(node) + "” failed: " + e.getMessage();
                if (!options.keepGoing()) {
                    return end(RunStatus.FAILED, message);
                }
                ran.put(node.id(), false);
                failed.add(node.id());
                if (firstFailure == null) {
                    firstFailure = message;
                }
                continue;
            }
            ran.put(node.id(), true);
            replaceLast(result);
            if (stopped) {
                return end(RunStatus.CANCELLED, "Stopped after “" + label(node) + "”.");
            }
        }
        if (!failed.isEmpty()) {
            return end(RunStatus.FAILED, failed.size() == 1 ? firstFailure
                    : failed.size() + " steps failed. The first: " + firstFailure);
        }
        return end(RunStatus.PASSED, null);
    }

    // --- order and branches

    /** Each step after those it depends on; among those that are ready, the highest on the canvas first. */
    private List<NodeDto> order() {
        Map<String, Integer> waiting = new HashMap<>();
        Map<String, List<String>> after = new HashMap<>();
        Map<String, NodeDto> byId = new HashMap<>();
        for (NodeDto node : nodes) {
            byId.put(node.id(), node);
            waiting.put(node.id(), 0);
            after.put(node.id(), new ArrayList<>());
        }
        for (EdgeDto edge : edges) {
            if (byId.containsKey(edge.source()) && byId.containsKey(edge.target())) {
                after.get(edge.source()).add(edge.target());
                waiting.merge(edge.target(), 1, Integer::sum);
            }
        }
        PriorityQueue<NodeDto> ready = new PriorityQueue<>(
                Comparator.comparingInt(NodeDto::y).thenComparingInt(NodeDto::x).thenComparingInt(nodes::indexOf));
        nodes.stream().filter(node -> waiting.get(node.id()) == 0).forEach(ready::add);
        List<NodeDto> order = new ArrayList<>();
        while (!ready.isEmpty()) {
            NodeDto node = ready.remove();
            order.add(node);
            for (String next : after.get(node.id())) {
                if (waiting.merge(next, -1, Integer::sum) == 0) {
                    ready.add(byId.get(next));
                }
            }
        }
        return order;
    }

    private boolean taken(NodeDto node) {
        List<EdgeDto> incoming = incoming(node);
        return incoming.isEmpty() || incoming.stream().anyMatch(edge -> Boolean.TRUE.equals(ran.get(edge.source()))
                && (edge.branch() == null || edge.branch() == branches.get(edge.source())));
    }

    private String skipReason(NodeDto node) {
        if (incoming(node).stream().anyMatch(edge -> failed.contains(edge.source()))) {
            return "Skipped: a step before it failed.";
        }
        boolean afterCondition = incoming(node).stream().anyMatch(edge -> edge.branch() != null
                && Boolean.TRUE.equals(ran.get(edge.source())));
        return afterCondition ? "Skipped: the condition went the other way." : "Skipped: the steps before it were skipped.";
    }

    private List<EdgeDto> incoming(NodeDto node) {
        return edges.stream().filter(edge -> edge.target().equals(node.id())).toList();
    }

    // --- steps

    private StepResult runStep(NodeDto node, WorkflowGraph graph, Instant started) {
        return switch (node.config()) {
            case NodeConfig.HttpRequest config -> sendRequest(node, config, started);
            case NodeConfig.MockRequest config -> mock(node, config, started);
            case NodeConfig.ExtractVariable config -> extract(node, config, graph, started);
            case NodeConfig.Assertion config -> assertion(node, config, graph, started);
            case NodeConfig.Condition config -> condition(node, config, started);
            case NodeConfig.Delay config -> {
                sleep(config.milliseconds());
                yield finished(node, started, Status.PASSED, "Waited " + config.milliseconds() + " ms.");
            }
            case NodeConfig.Transform config -> transform(node, config, started);
        };
    }

    private StepResult sendRequest(NodeDto node, NodeConfig.HttpRequest config, Instant started) {
        RequestResponse saved;
        try {
            saved = services.request(config.requestId());
        } catch (NotFoundException e) {
            throw new StepFailure("The request was deleted. Choose another one.", null);
        }
        RequestDefinition definition = saved.definition();
        // A step without a name of its own is shown by its request's, as on the canvas.
        String name = node.name().isEmpty() ? saved.name() : node.name();
        SendResult result = services.send(definition, this::lookup, Set.copyOf(variables.keySet()), () -> stopped);
        if (stopped) {
            throw new Stopped();
        }
        StepResult.Sent sent = new StepResult.Sent(definition.method().name(),
                result.safeUrl() != null ? result.safeUrl() : definition.url());
        if (result.error() != null) {
            throw new StepFailure(result.error().message(), new StepResult(node.id(), name, type(node),
                    Status.FAILED, result.error().message(), started, elapsed(started), null, sent, null, null, null));
        }
        // Later steps read the whole response. Only what is kept is cut short.
        responses.put(node.id(), result.response());
        Response response = shortened(result.response());
        // The checks saved with the request hold wherever it is sent.
        List<CheckResult> checks = result.checks().isEmpty() ? null : result.checks();
        long failed = result.checks().stream().filter(check -> !check.passed()).count();
        if (failed > 0) {
            String message = failed == 1 ? "1 check of the request failed." : failed + " checks of the request failed.";
            throw new StepFailure(message, new StepResult(node.id(), name, type(node), Status.FAILED, message, started,
                    elapsed(started), null, sent, response, null, checks));
        }
        return new StepResult(node.id(), name, type(node), Status.PASSED, describe(response), started,
                elapsed(started), null, sent, response, null, checks);
    }

    private StepResult mock(NodeDto node, NodeConfig.MockRequest config, Instant started) {
        sleep(config.milliseconds());
        String body = interpolate(config.body());
        String trimmed = body.strip();
        boolean json = trimmed.startsWith("{") || trimmed.startsWith("[");
        Response whole = new Response(config.status(), "", List.of(),
                json ? "application/json" : "text/plain", body, false,
                body.getBytes(StandardCharsets.UTF_8).length, config.milliseconds());
        responses.put(node.id(), whole);
        Response response = shortened(whole);
        return new StepResult(node.id(), node.name(), type(node), Status.PASSED, describe(response), started,
                elapsed(started), null, null, response, null, null);
    }

    private StepResult extract(NodeDto node, NodeConfig.ExtractVariable config, WorkflowGraph graph,
            Instant started) {
        Response response = responseFor(node, config.from(), graph);
        Map<String, String> set = new LinkedHashMap<>();
        for (NodeConfig.Extraction extraction : config.variables()) {
            String value = read(response, extraction.source(), extraction.path());
            if (value == null) {
                String message = where(extraction.source(), extraction.path()) + " found nothing.";
                throw new StepFailure(message, new StepResult(node.id(), node.name(), type(node), Status.FAILED,
                        message, started, elapsed(started), null, null, null, Map.copyOf(set), null));
            }
            variables.put(extraction.name(), value);
            set.put(extraction.name(), value);
        }
        return new StepResult(node.id(), node.name(), type(node), Status.PASSED,
                "Set " + String.join(", ", set.keySet()) + ".", started, elapsed(started), null, null, null, set, null);
    }

    private StepResult assertion(NodeDto node, NodeConfig.Assertion config, WorkflowGraph graph, Instant started) {
        Response response = responseFor(node, config.from(), graph);
        List<CheckResult> checks = ResponseChecks.evaluate(response, config.checks(), this::interpolate);
        long failed = checks.stream().filter(check -> !check.passed()).count();
        if (failed > 0) {
            String message = failed == 1 ? "1 check failed." : failed + " checks failed.";
            throw new StepFailure(message, new StepResult(node.id(), node.name(), type(node), Status.FAILED, message,
                    started, elapsed(started), null, null, null, null, checks));
        }
        return new StepResult(node.id(), node.name(), type(node), Status.PASSED,
                checks.size() == 1 ? "The check passed." : "All " + checks.size() + " checks passed.", started,
                elapsed(started), null, null, null, null, checks);
    }

    private StepResult condition(NodeDto node, NodeConfig.Condition config, Instant started) {
        String left = interpolate(config.left());
        String right = interpolate(config.right());
        boolean holds = compare(left, config.operator(), right);
        Branch branch = holds ? Branch.TRUE : Branch.FALSE;
        branches.put(node.id(), branch);
        String description = "“" + left + "” " + words(config.operator())
                + (config.operator() == Operator.EXISTS ? "" : " “" + right + "”");
        return new StepResult(node.id(), node.name(), type(node), Status.PASSED,
                (holds ? "True: " : "False: ") + description, started, elapsed(started), branch, null, null, null,
                null);
    }

    private StepResult transform(NodeDto node, NodeConfig.Transform config, Instant started) {
        Map<String, String> set = new LinkedHashMap<>();
        for (NodeConfig.Assignment assignment : config.variables()) {
            String value = interpolate(assignment.value());
            variables.put(assignment.name(), value);
            set.put(assignment.name(), value);
        }
        return new StepResult(node.id(), node.name(), type(node), Status.PASSED,
                "Set " + String.join(", ", set.keySet()) + ".", started, elapsed(started), null, null, null, set, null);
    }

    // --- values

    private String lookup(String name) {
        if (name.startsWith("$")) {
            return options.dynamic().value(name);
        }
        return variables.containsKey(name) ? variables.get(name) : environment.apply(name);
    }

    private String interpolate(String text) {
        VariableInterpolator interpolator = new VariableInterpolator(this::lookup, variables::containsKey);
        String result;
        try {
            result = interpolator.apply(text);
        } catch (CircularVariableException e) {
            throw new StepFailure(e.getMessage(), null);
        } catch (SecretUnreadableException e) {
            throw new StepFailure("A secret variable in this environment cannot be read. Enter its value again.", null);
        }
        if (!interpolator.missing().isEmpty()) {
            throw new StepFailure("No variable is named " + String.join(", ", interpolator.missing()) + ".", null);
        }
        return result;
    }

    /** The response chosen in the step, or the latest of those before it. */
    private Response responseFor(NodeDto node, String from, WorkflowGraph graph) {
        if (!from.isEmpty()) {
            Response response = responses.get(from);
            if (response == null) {
                throw new StepFailure("The chosen request did not run.", null);
            }
            return response;
        }
        Set<String> before = graph.upstream(node.id());
        Response latest = null;
        for (Map.Entry<String, Response> entry : responses.entrySet()) {
            if (before.contains(entry.getKey())) {
                latest = entry.getValue();
            }
        }
        if (latest == null) {
            throw new StepFailure("No request ran before it.", null);
        }
        return latest;
    }

    // --- bookkeeping

    private void sleep(long milliseconds) {
        long until = System.nanoTime() + milliseconds * 1_000_000;
        try {
            while (!stopped) {
                long left = until - System.nanoTime();
                if (left <= 0) {
                    return;
                }
                Thread.sleep(Math.min(left / 1_000_000 + 1, 100));
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        throw new Stopped();
    }

    private StepResult finished(NodeDto node, Instant started, Status status, String message) {
        return new StepResult(node.id(), node.name(), type(node), status, message, started, elapsed(started), null,
                null, null, null, null);
    }

    private long elapsed(Instant started) {
        return Math.max(0, clock.millis() - started.toEpochMilli());
    }

    private void add(StepResult step) {
        steps.add(step);
        publish();
    }

    private void replaceLast(StepResult step) {
        steps.set(steps.size() - 1, step);
        publish();
    }

    private void publish() {
        progress.accept(new Progress(List.copyOf(steps), Map.copyOf(variables)));
    }

    private Outcome end(RunStatus status, String message) {
        return new Outcome(status, message, List.copyOf(steps), new LinkedHashMap<>(variables));
    }

    private static Response shortened(Response response) {
        String body = response.body();
        if (body == null || body.length() <= MAX_BODY_CHARS) {
            return response;
        }
        return new Response(response.status(), response.reason(), response.headers(), response.contentType(),
                body.substring(0, MAX_BODY_CHARS), true, response.sizeBytes(), response.durationMs());
    }

    private static String describe(Response response) {
        return (response.status() + " " + response.reason()).strip() + " · " + response.durationMs() + " ms";
    }

    private static String type(NodeDto node) {
        return switch (node.config()) {
            case NodeConfig.HttpRequest ignored -> "HTTP_REQUEST";
            case NodeConfig.ExtractVariable ignored -> "EXTRACT_VARIABLE";
            case NodeConfig.Assertion ignored -> "ASSERTION";
            case NodeConfig.Condition ignored -> "CONDITION";
            case NodeConfig.Delay ignored -> "DELAY";
            case NodeConfig.Transform ignored -> "TRANSFORM";
            case NodeConfig.MockRequest ignored -> "MOCK_REQUEST";
        };
    }

    private static String label(NodeDto node) {
        if (!node.name().isEmpty()) {
            return node.name();
        }
        return switch (node.config()) {
            case NodeConfig.HttpRequest ignored -> "HTTP request";
            case NodeConfig.ExtractVariable ignored -> "Extract variables";
            case NodeConfig.Assertion ignored -> "Assertion";
            case NodeConfig.Condition ignored -> "Condition";
            case NodeConfig.Delay ignored -> "Delay";
            case NodeConfig.Transform ignored -> "Transform";
            case NodeConfig.MockRequest ignored -> "Mock request";
        };
    }

    /** A step that failed, with what it did up to then, or null to describe it from its message. */
    private static class StepFailure extends RuntimeException {
        final StepResult result;

        StepFailure(String message, StepResult result) {
            super(message, null, false, false);
            this.result = result;
        }
    }
}
