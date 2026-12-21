package com.reqo.request.send;

import com.reqo.request.RequestDefinition;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * @param environmentId the environment supplying variables, or null for none
 * @param projectId     the project shown while sending, kept with the request in the history, or null
 * @param requestId     the saved request that was sent, or null when it is not saved
 * @param name          the name of the request, or empty
 * @param sendId        a name the caller picks for this send, so that it can cancel it, or null
 */
public record SendInput(
        String environmentId,
        @NotNull @Valid RequestDefinition definition,
        String projectId,
        String requestId,
        @Size(max = 120, message = "Use 120 characters or fewer.") String name,
        @Pattern(regexp = SEND_ID, message = "Use letters, digits and dashes.") String sendId) {

    public static final String SEND_ID = "[A-Za-z0-9-]{1,64}";

    public SendInput {
        name = name == null ? "" : name.strip();
    }

    public SendInput(String environmentId, RequestDefinition definition) {
        this(environmentId, definition, null, null, "", null);
    }
}
