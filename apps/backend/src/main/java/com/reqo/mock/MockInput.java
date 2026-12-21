package com.reqo.mock;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** @param port where it listens, on 127.0.0.1. Below 1024 needs rights that Reqo does not ask for. */
public record MockInput(
        @NotBlank(message = "Enter a name.") @Size(max = 120, message = "Use 120 characters or fewer.") String name,
        @Min(value = 1024, message = "Use a port from 1024 to 65535.") @Max(value = 65535, message = "Use a port from 1024 to 65535.")
        int port,
        @NotNull(message = "Give the routes, resources and scenarios.") @Valid MockDefinition definition) {

    public MockInput {
        name = name == null ? null : name.strip();
    }
}
