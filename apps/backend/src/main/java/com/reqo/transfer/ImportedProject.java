package com.reqo.transfer;

import com.reqo.project.ProjectResponse;
import java.time.Instant;

/**
 * A project made from files.
 *
 * @param secretsKept how many secret variables, empty in the files, took their values from {@code keptFrom}
 * @param keptFrom    the name of the project of the same name that had them, or null when there was none
 */
public record ImportedProject(String id, String name, String description, Instant createdAt, Instant updatedAt,
        int secretsKept, String keptFrom) {

    static ImportedProject of(ProjectResponse project, int secretsKept, String keptFrom) {
        return new ImportedProject(project.id(), project.name(), project.description(), project.createdAt(),
                project.updatedAt(), secretsKept, keptFrom);
    }
}
