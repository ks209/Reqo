package com.reqo.execution;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;

/**
 * @param environmentId the environment supplying variables, or null for none
 * @param keepGoing     whether the steps that do not depend on a failed step still run
 * @param resetMocks    whether the project's running mock servers go back to their starting data first
 * @param seed          makes {{$random...}} values the same in every run with it; null for new values each time
 * @param iterations    how many times to run, when there is no data; null for once
 * @param data          rows as CSV with a header line, or a JSON array of objects: one iteration each, with the row's
 *                      values as variables
 */
public record RunInput(String environmentId, Boolean keepGoing, Boolean resetMocks, Long seed,
        @Min(value = 1, message = "Run at least once.") @Max(value = RunData.MAX_ROWS,
                message = "Run " + RunData.MAX_ROWS + " times or fewer.") Integer iterations,
        @Size(max = 1_000_000, message = "Use data of 1 MB or less.") String data) {

    public RunInput {
        keepGoing = Boolean.TRUE.equals(keepGoing);
        resetMocks = Boolean.TRUE.equals(resetMocks);
        data = data == null ? "" : data;
    }

    public RunInput(String environmentId) {
        this(environmentId, false, false, null, null, "");
    }
}
