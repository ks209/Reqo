package com.reqo.execution;

import java.util.List;
import java.util.Map;

/** What a finished run keeps of its steps, and of each iteration when it ran over data or repeated. */
record StoredRun(List<StepResult> steps, Map<String, String> variables, List<Iteration> iterations) {}
