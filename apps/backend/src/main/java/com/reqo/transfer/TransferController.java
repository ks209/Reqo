package com.reqo.transfer;

import com.reqo.project.ProjectResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class TransferController {

    private final ProjectTransfer projects;
    private final ApiImport apis;

    TransferController(ProjectTransfer projects, ApiImport apis) {
        this.projects = projects;
        this.apis = apis;
    }

    record ImportText(@NotNull @Size(max = 20_000_000, message = "Use a file of 20 MB or less.") String text) {}

    @GetMapping("/api/projects/{projectId}/files")
    ProjectFiles export(@PathVariable String projectId) {
        return projects.export(projectId);
    }

    @PostMapping("/api/projects/import")
    @ResponseStatus(HttpStatus.CREATED)
    ImportedProject importProject(@RequestBody @Valid ProjectFiles files) {
        return projects.importFilesKeepingSecrets(files);
    }

    @PostMapping("/api/projects/{projectId}/import")
    ApiImport.Result importApi(@PathVariable String projectId, @RequestBody @Valid ImportText input) {
        return apis.importText(projectId, input.text());
    }
}
