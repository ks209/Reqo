package com.reqo.execution;

import java.util.List;
import java.util.Map;

/**
 * One pass of a run over a data row, or one of its repeats. A passed iteration keeps its steps without their response
 * bodies, except the last, so that a long run stays small.
 *
 * @param data the row's values, empty for a repeat
 */
public record Iteration(int number, RunStatus status, String message, Map<String, String> data, List<StepResult> steps,
        Map<String, String> variables) {}
