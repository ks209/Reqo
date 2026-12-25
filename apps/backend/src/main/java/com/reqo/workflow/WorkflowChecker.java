package com.reqo.workflow;

import com.reqo.check.Check;
import com.reqo.check.ResponseChecks;
import com.reqo.check.Source;
import com.reqo.common.variables.VariableInterpolator;
import com.reqo.workflow.NodeConfig.Assertion;
import com.reqo.workflow.NodeConfig.Condition;
import com.reqo.workflow.NodeConfig.Delay;
import com.reqo.workflow.NodeConfig.ExtractVariable;
import com.reqo.workflow.NodeConfig.Extraction;
import com.reqo.workflow.NodeConfig.HttpRequest;
import com.reqo.workflow.NodeConfig.MockRequest;
import com.reqo.workflow.NodeConfig.ReadsResponse;
import com.reqo.workflow.NodeConfig.Transform;
import com.reqo.workflow.WorkflowResponse.Problem;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Finds what keeps a workflow from running: missing or wrong settings, at most one for each step. */
class WorkflowChecker {

    private static final int MAX_WAIT_MS = 600_000;

    private final List<NodeDto> nodes;
    private final WorkflowGraph graph;
    private final Map<String, NodeDto> byId;
    private final Set<String> requestIds;

    /** @param requestIds the saved requests of the project */
    WorkflowChecker(List<NodeDto> nodes, List<EdgeDto> edges, Set<String> requestIds) {
        this.nodes = nodes;
        this.graph = new WorkflowGraph(nodes, edges);
        this.byId = nodes.stream().collect(Collectors.toMap(NodeDto::id, Function.identity()));
        this.requestIds = requestIds;
    }

    List<Problem> problems() {
        List<Problem> problems = new ArrayList<>();
        for (NodeDto node : nodes) {
            String message = check(node);
            if (message != null) {
                problems.add(new Problem(node.id(), message));
            }
        }
        return problems;
    }

    /** Gives the first problem of a step, or null. */
    private String check(NodeDto node) {
        return switch (node.config()) {
            case HttpRequest config -> config.requestId().isEmpty() ? "Choose a request."
                    : requestIds.contains(config.requestId()) ? null : "The request was deleted. Choose another one.";
            case ExtractVariable config -> first(checkResponse(node, config),
                    config.variables().isEmpty() ? "Add a variable to extract." : null,
                    firstOf(config.variables(), WorkflowChecker::checkExtraction));
            case Assertion config -> first(checkResponse(node, config),
                    config.checks().isEmpty() ? "Add a check." : null,
                    firstOf(config.checks(), WorkflowChecker::checkCheck));
            case Condition config -> first(config.left().isBlank() ? "Enter a value to compare." : null,
                    checkExpected(config.operator(), config.right()));
            case Delay config -> config.milliseconds() < 1 || config.milliseconds() > MAX_WAIT_MS
                    ? "Wait between 1 ms and 10 minutes." : null;
            case Transform config -> first(
                    config.variables().isEmpty() ? "Add a variable to set." : null,
                    firstOf(config.variables(), variable -> checkName(variable.name())));
            case MockRequest config -> first(
                    config.status() < 100 || config.status() > 599 ? "Use a status code from 100 to 599." : null,
                    config.milliseconds() < 0 || config.milliseconds() > MAX_WAIT_MS
                            ? "Wait 10 minutes or less." : null);
        };
    }

    private String checkResponse(NodeDto node, ReadsResponse config) {
        Set<String> responses = graph.upstream(node.id()).stream()
                .filter(id -> byId.get(id).config() instanceof HttpRequest
                        || byId.get(id).config() instanceof MockRequest)
                .collect(Collectors.toSet());
        if (responses.isEmpty()) {
            return "Connect it after a request.";
        }
        return config.from().isEmpty() || responses.contains(config.from())
                ? null : "The chosen request does not run before this step.";
    }

    private static String checkExtraction(Extraction extraction) {
        return first(checkName(extraction.name()), checkPath(extraction.source(), extraction.path()));
    }

    private static String checkCheck(Check check) {
        return first(checkPath(check.source(), check.path()), checkExpected(check.operator(), check.expected()));
    }

    /** Expected values with variables are checked when they are filled in. */
    private static String checkExpected(com.reqo.check.Operator operator, String expected) {
        if (expected.contains("{{")) {
            return null;
        }
        String problem = ResponseChecks.expectedProblem(operator, expected);
        return problem == null ? null : problem + ".";
    }

    private static String checkName(String name) {
        return name.isBlank() ? "Name the variable."
                : name.matches(VariableInterpolator.NAME_PATTERN) ? null
                : "“" + name + "” is not a valid variable name.";
    }

    private static String checkPath(Source source, String path) {
        return ResponseChecks.problem(source, path);
    }

    private static <T> String firstOf(List<T> items, Function<T, String> check) {
        return first(items.stream().map(check).toArray(String[]::new));
    }

    private static String first(String... messages) {
        return Stream.of(messages).filter(Objects::nonNull).findFirst().orElse(null);
    }
}
