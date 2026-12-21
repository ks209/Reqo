package com.reqo.mock;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class MockController {

    /** @param scenarioId null for the usual responses */
    record ScenarioChoice(@Pattern(regexp = MockDefinition.ID) String scenarioId) {}

    private final MockService service;

    MockController(MockService service) {
        this.service = service;
    }

    @GetMapping("/api/projects/{projectId}/mocks")
    List<MockResponse.Summary> list(@PathVariable String projectId) {
        return service.list(projectId);
    }

    @PostMapping("/api/projects/{projectId}/mocks")
    @ResponseStatus(HttpStatus.CREATED)
    MockResponse create(@PathVariable String projectId, @Valid @RequestBody MockInput input) {
        return service.create(projectId, input);
    }

    @GetMapping("/api/mocks/{id}")
    MockResponse get(@PathVariable String id) {
        return service.get(id);
    }

    @PutMapping("/api/mocks/{id}")
    MockResponse update(@PathVariable String id, @Valid @RequestBody MockInput input) {
        return service.update(id, input);
    }

    @DeleteMapping("/api/mocks/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable String id) {
        service.delete(id);
    }

    @PostMapping("/api/mocks/{id}/start")
    MockResponse start(@PathVariable String id) {
        return service.start(id);
    }

    @PostMapping("/api/mocks/{id}/stop")
    MockResponse stop(@PathVariable String id) {
        return service.stop(id);
    }

    @PutMapping("/api/mocks/{id}/scenario")
    MockResponse scenario(@PathVariable String id, @Valid @RequestBody ScenarioChoice choice) {
        return service.setScenario(id, choice.scenarioId());
    }

    /** Puts the resources back to their seeds. */
    @PostMapping("/api/mocks/{id}/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reset(@PathVariable String id) {
        service.reset(id);
    }

    @GetMapping("/api/mocks/{id}/activity")
    MockService.Activity activity(@PathVariable String id, @RequestParam(defaultValue = "0") long after) {
        return service.activity(id, after);
    }

    /** @param path such as /users?page=2 */
    @GetMapping("/api/mocks/{id}/peek")
    MockService.Peek peek(@PathVariable String id,
            @RequestParam @Pattern(regexp = "/[^\\s#]{0,2000}", message = "Start the path with /.") String path) {
        return service.peek(id, path);
    }

    @DeleteMapping("/api/mocks/{id}/log")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void clearLog(@PathVariable String id) {
        service.clearLog(id);
    }
}
