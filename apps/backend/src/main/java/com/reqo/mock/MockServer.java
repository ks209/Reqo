package com.reqo.mock;

import com.reqo.storage.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "mock_servers")
class MockServer extends BaseEntity {

    @Column(name = "project_id", nullable = false, updatable = false, length = 36)
    private String projectId;

    @Column(nullable = false, length = 120)
    private String name;

    @Column(nullable = false)
    private int port;

    /** {@link MockDefinition} as JSON. */
    @Column(nullable = false)
    private String definition;

    protected MockServer() {}

    MockServer(String projectId, String name, int port, String definition, Instant now) {
        super(now);
        this.projectId = projectId;
        set(name, port, definition);
    }

    void update(String name, int port, String definition, Instant now) {
        set(name, port, definition);
        touch(now);
    }

    private void set(String name, int port, String definition) {
        this.name = name;
        this.port = port;
        this.definition = definition;
    }

    String getProjectId() {
        return projectId;
    }

    String getName() {
        return name;
    }

    int getPort() {
        return port;
    }

    String getDefinition() {
        return definition;
    }
}
