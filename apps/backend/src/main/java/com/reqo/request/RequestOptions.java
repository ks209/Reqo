package com.reqo.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

/**
 * How a request is sent.
 *
 * @param followRedirects whether redirects are followed, up to ten; credentials are not sent to another host
 * @param timeoutSeconds  the limit for the whole exchange, or null for the default
 */
public record RequestOptions(
        Boolean followRedirects,
        @Min(value = 1, message = "Use at least 1 second.") @Max(value = MAX_TIMEOUT_SECONDS,
                message = "Use " + MAX_TIMEOUT_SECONDS + " seconds or fewer.") Integer timeoutSeconds) {

    public static final int MAX_TIMEOUT_SECONDS = 300;

    public static final RequestOptions DEFAULT = new RequestOptions(false, null);

    public RequestOptions {
        // A Boolean, so that a missing value reads as false rather than failing.
        followRedirects = Boolean.TRUE.equals(followRedirects);
    }
}
