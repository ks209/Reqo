package com.reqo.mock;

import com.reqo.common.error.NotFoundException;
import com.reqo.project.ProjectService;
import java.io.IOException;
import java.net.BindException;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Service
@Transactional
public class MockService {

    private final MockServerRepository servers;
    private final ProjectService projects;
    private final MockRuntime runtime;
    private final JsonMapper json;
    private final Clock clock;

    MockService(MockServerRepository servers, ProjectService projects, MockRuntime runtime, JsonMapper json, Clock clock) {
        this.servers = servers;
        this.projects = projects;
        this.runtime = runtime;
        this.json = json;
        this.clock = clock;
    }

    public List<MockResponse.Summary> list(String projectId) {
        projects.get(projectId);
        return servers.findByProject(projectId).stream()
                .map(server -> new MockResponse.Summary(server.getId(), server.getName(), server.getPort(),
                        runtime.isRunning(server.getId())))
                .toList();
    }

    public MockResponse get(String id) {
        return toResponse(find(id));
    }

    public MockResponse create(String projectId, MockInput input) {
        projects.get(projectId);
        return toResponse(servers.save(new MockServer(projectId, input.name(), input.port(), write(input.definition()),
                clock.instant())));
    }

    /** A running mock answers from the new definition at once, and moves if its port changed. */
    public MockResponse update(String id, MockInput input) {
        MockServer server = find(id);
        boolean moved = server.getPort() != input.port();
        server.update(input.name(), input.port(), write(input.definition()), clock.instant());
        if (runtime.isRunning(id)) {
            if (moved) {
                start(server);
            } else {
                runtime.update(id, input.definition());
            }
        }
        return toResponse(server);
    }

    public void delete(String id) {
        MockServer server = find(id);
        runtime.forget(id);
        servers.delete(server);
    }

    public MockResponse start(String id) {
        MockServer server = find(id);
        start(server);
        return toResponse(server);
    }

    public MockResponse stop(String id) {
        MockServer server = find(id);
        runtime.stop(id);
        return toResponse(server);
    }

    /** @param scenarioId null for the usual responses */
    public MockResponse setScenario(String id, String scenarioId) {
        MockServer server = find(id);
        if (scenarioId != null && read(server).scenarios().stream().noneMatch(s -> s.id().equals(scenarioId))) {
            throw new NotFoundException("Scenario", scenarioId);
        }
        runtime.setScenario(id, scenarioId);
        return toResponse(server);
    }

    /** Puts the running mock servers of a project back to their starting data. Gives how many there were. */
    public int resetRunning(String projectId) {
        int count = 0;
        for (MockServer server : servers.findByProject(projectId)) {
            if (runtime.isRunning(server.getId()) && runtime.reset(server.getId())) {
                count++;
            }
        }
        return count;
    }

    public void reset(String id) {
        find(id);
        runtime.reset(id);
    }

    /** The requests that reached it after the given one, and the current items of its resources. */
    public Activity activity(String id, long after) {
        find(id);
        return new Activity(runtime.isRunning(id), runtime.log(id, after), runtime.items(id));
    }

    /** What a GET of the path answers now, for the UI Playground. */
    public Peek peek(String id, String target) {
        MockServer server = find(id);
        int question = target.indexOf('?');
        String path = question < 0 ? target : target.substring(0, question);
        MockEngine.Reply reply = runtime.peek(id, read(server), path, question < 0 ? null : target.substring(question + 1));
        return new Peek(reply.status(), reply.body(), reply.matched());
    }

    public record Peek(int status, String body, String matched) {}

    public void clearLog(String id) {
        find(id);
        runtime.clearLog(id);
    }

    public record Activity(boolean running, List<MockRuntime.LogEntry> log, Map<String, List<JsonNode>> items) {}

    private void start(MockServer server) {
        try {
            runtime.start(server.getId(), server.getPort(), read(server));
        } catch (BindException e) {
            throw problem(HttpStatus.CONFLICT, "PORT_IN_USE", "Port " + server.getPort()
                    + " is used by another program or mock. Choose another port, or stop that one.", e);
        } catch (IOException e) {
            throw problem(HttpStatus.CONFLICT, "MOCK_NOT_STARTED", "The mock could not start: " + e.getMessage(), e);
        }
    }

    private MockServer find(String id) {
        return servers.findById(id).orElseThrow(() -> new NotFoundException("Mock server", id));
    }

    private String write(MockDefinition definition) {
        return json.writeValueAsString(definition);
    }

    private MockDefinition read(MockServer server) {
        return json.readValue(server.getDefinition(), MockDefinition.class);
    }

    private MockResponse toResponse(MockServer server) {
        return new MockResponse(server.getId(), server.getProjectId(), server.getName(), server.getPort(), read(server),
                runtime.isRunning(server.getId()), runtime.scenario(server.getId()));
    }

    private static ErrorResponseException problem(HttpStatus status, String code, String message, Exception cause) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, message);
        problem.setProperty("code", code);
        return new ErrorResponseException(status, problem, cause);
    }
}
