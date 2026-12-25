package com.reqo.request;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * One row of a parameter, header or form table.
 *
 * @param file whether the row is a file of a multipart form, whose value is the file's path on this computer. Only
 *             files the user picked in the app's dialog are allowed, which the app checks before it sends or saves.
 */
public record KeyValue(String name, String value, boolean enabled,
        @JsonInclude(JsonInclude.Include.NON_DEFAULT) Boolean file) {

    public KeyValue {
        name = name == null ? "" : name;
        value = value == null ? "" : value;
        file = Boolean.TRUE.equals(file);
    }

    public KeyValue(String name, String value, boolean enabled) {
        this(name, value, enabled, false);
    }

    /** Whether the row takes part in the request. Rows without a name are unfinished. */
    public boolean active() {
        return enabled && !name.isBlank();
    }
}
