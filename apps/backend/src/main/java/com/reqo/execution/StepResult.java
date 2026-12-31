package com.reqo.execution;

import com.reqo.check.CheckResult;
import com.reqo.request.send.SendResult;
import com.reqo.workflow.EdgeDto.Branch;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * What one step did. Fields that do not apply to its kind are null.
 *
 * @param message   a line to show: the outcome, or why it failed or was skipped
 * @param branch    the outcome of a condition
 * @param request   the request a step sent, with variables replaced and secrets left out
 * @param response  the response it got, or gave for a mock; a long body is cut short
 * @param variables the variables it set
 * @param checks    the checks of an assertion, each with what was found
 */
public record StepResult(String nodeId, String name, String type, Status status, String message, Instant startedAt,
        Long durationMs, Branch branch, Sent request, SendResult.Response response, Map<String, String> variables,
        List<CheckResult> checks) {

    public enum Status { RUNNING, PASSED, FAILED, SKIPPED }

    public record Sent(String method, String url) {}

    static StepResult running(String nodeId, String name, String type, Instant startedAt) {
        return new StepResult(nodeId, name, type, Status.RUNNING, null, startedAt, null, null, null, null, null, null);
    }

    /** The same step, failed. For one that was running when the run ended by surprise. */
    StepResult failed(String reason) {
        return new StepResult(nodeId, name, type, Status.FAILED, reason, startedAt, durationMs, branch, request, response,
                variables, checks);
    }

    static StepResult skipped(String nodeId, String name, String type, String message) {
        return new StepResult(nodeId, name, type, Status.SKIPPED, message, null, null, null, null, null, null, null);
    }
}
