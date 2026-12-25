package com.reqo.transfer;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * A project as plain files, to keep in git or share: reqo.json, then one JSON file for each request, environment,
 * workflow and mock. Paths use forward slashes and stay inside the project folder.
 */
public record ProjectFiles(@NotNull @Size(max = ProjectFiles.MAX_FILES, message = "Use 5000 files or fewer.")
        List<@Valid File> files) {

    static final int MAX_FILES = 5000;

    public record File(@NotBlank @Size(max = 400) String path, @NotNull @Size(max = 5_000_000) String content) {}
}
