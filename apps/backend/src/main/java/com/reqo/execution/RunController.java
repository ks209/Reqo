package com.reqo.execution;

import jakarta.validation.Valid;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class RunController {

    private final RunService service;

    RunController(RunService service) {
        this.service = service;
    }

    /** Starts a run and returns at once. Ask for the run to follow it. */
    @PostMapping("/api/workflows/{workflowId}/runs")
    @ResponseStatus(HttpStatus.CREATED)
    RunResponse start(@PathVariable String workflowId, @RequestBody(required = false) @Valid RunInput input) {
        return service.start(workflowId, input);
    }

    /** The newest first. */
    @GetMapping("/api/projects/{projectId}/runs")
    List<RunSummary> list(@PathVariable String projectId) {
        return service.list(projectId);
    }

    @DeleteMapping("/api/projects/{projectId}/runs")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void clear(@PathVariable String projectId) {
        service.clear(projectId);
    }

    @GetMapping("/api/runs/{id}")
    RunResponse get(@PathVariable String id) {
        return service.get(id);
    }

    /** The run as JUnit XML or a page, with a file name to suggest. Only for a run that has ended. */
    @GetMapping("/api/runs/{id}/report")
    RunReports.Report report(@PathVariable String id, @RequestParam RunReports.Format format) {
        return service.report(id, format);
    }

    @PostMapping("/api/runs/{id}/cancel")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancel(@PathVariable String id) {
        service.cancel(id);
    }

    @DeleteMapping("/api/runs/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable String id) {
        service.delete(id);
    }
}
