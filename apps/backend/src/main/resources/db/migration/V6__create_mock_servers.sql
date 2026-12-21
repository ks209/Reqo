-- A mock server of a project. definition is JSON: its routes, resources and scenarios. What a running mock holds, its
-- resources' current items and its log, stays in memory.
CREATE TABLE mock_servers (
    id         VARCHAR(36)  NOT NULL PRIMARY KEY,
    project_id VARCHAR(36)  NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name       VARCHAR(120) NOT NULL,
    port       INTEGER      NOT NULL,
    definition TEXT         NOT NULL,
    created_at BIGINT       NOT NULL,
    updated_at BIGINT       NOT NULL
);

CREATE INDEX idx_mock_servers_project ON mock_servers (project_id, created_at);
