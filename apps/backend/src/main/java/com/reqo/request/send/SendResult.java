package com.reqo.request.send;

import com.reqo.check.CheckResult;
import java.util.List;

/**
 * Exactly one of {@code response} and {@code error} is set.
 *
 * @param url    the address after replacing variables, or after the last redirect that was followed; null if the
 *               request could not be built
 * @param safeUrl the same address without secrets, for what is kept and for AI assistants; null like {@code url}
 * @param checks the request's checks on the response, empty when there is none or no response
 * @param note   a line about the response to show beside it, such as that it was stopped early, or null
 */
public record SendResult(String url, String safeUrl, Response response, Failure error, List<CheckResult> checks,
        String note) {

    public SendResult {
        checks = checks == null ? List.of() : List.copyOf(checks);
    }

    public SendResult(String url, String safeUrl, Response response, Failure error, List<CheckResult> checks) {
        this(url, safeUrl, response, error, checks, null);
    }

    /** One read back from where it was kept, where the address has no secrets. */
    public static SendResult kept(String safeUrl, Response response, Failure error) {
        return new SendResult(safeUrl, safeUrl, response, error, List.of());
    }

    /**
     * @param body      the decoded text, or null when the body is binary
     * @param truncated whether the body was cut off at the size limit
     */
    public record Response(int status, String reason, List<Header> headers, String contentType, String body,
            boolean truncated, long sizeBytes, long durationMs) {}

    public record Header(String name, String value) {}

    public record Failure(String code, String message) {}

    static SendResult failure(String url, String safeUrl, String code, String message) {
        return new SendResult(url, safeUrl, null, new Failure(code, message), List.of());
    }
}
