package com.reqo.execution;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * A run with what each step did, in the order the steps ran.
 *
 * @param message   why it failed or stopped, or null
 * @param variables  the variables the steps set, by the end or so far
 * @param iterations each pass over a data row or repeat, empty for a plain run. Then steps and variables are those of
 *                   the first failed iteration, or of the last.
 */
public record RunResponse(String id, String workflowId, String projectId, String workflowName, String environmentId,
        RunStatus status, String message, List<StepResult> steps, Map<String, String> variables,
        List<Iteration> iterations, Instant startedAt,
        Instant finishedAt) {}
