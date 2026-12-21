package com.reqo.mock;

/**
 * A mock server, and whether it runs.
 *
 * @param scenarioId the scenario it answers in, or null for the usual responses
 */
public record MockResponse(String id, String projectId, String name, int port, MockDefinition definition, boolean running,
        String scenarioId) {

    public record Summary(String id, String name, int port, boolean running) {}
}
