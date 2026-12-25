package com.reqo.execution;

/**
 * @param environmentId the environment supplying variables, or null for none
 * @param keepGoing     whether the steps that do not depend on a failed step still run
 * @param resetMocks    whether the project's running mock servers go back to their starting data first
 * @param seed          makes {{$random...}} values the same in every run with it; null for new values each time
 */
public record RunInput(String environmentId, Boolean keepGoing, Boolean resetMocks, Long seed) {

    public RunInput {
        keepGoing = Boolean.TRUE.equals(keepGoing);
        resetMocks = Boolean.TRUE.equals(resetMocks);
    }

    public RunInput(String environmentId) {
        this(environmentId, false, false, null);
    }
}
