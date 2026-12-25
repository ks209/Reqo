package com.reqo.capture;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * What the connected apps do with some of their calls: answer them with a made-up response, slow them down, or fail
 * them. Apps hold the rules only while they are connected, so none is left changed once capture stops.
 *
 * @param method      only calls with this method, or any when blank
 * @param urlContains only calls whose URL contains this; blank for every call
 * @param delayMs     how long to wait before the call goes on, or fails, or is answered
 * @param bytesPerSecond how fast the response comes in, or 0 for as fast as the network gives it
 * @param status      the made-up response's status
 * @param failure     how the call fails
 */
record CaptureRule(
        @NotNull @Pattern(regexp = "[A-Za-z0-9-]{1,40}") String id,
        Boolean enabled,
        @Pattern(regexp = "[A-Za-z]{0,20}", message = "must be an HTTP method") String method,
        @Size(max = 2000) String urlContains,
        @NotNull Outcome outcome,
        @Min(0) @Max(120_000) Integer delayMs,
        @Min(0) @Max(100_000_000) Long bytesPerSecond,
        @Min(100) @Max(599) Integer status,
        @Size(max = 200) String contentType,
        @Size(max = 1_000_000) String body,
        Failure failure) {

    enum Outcome { PASS, MOCK, FAIL }

    enum Failure { TIMEOUT, OFFLINE, RESET }

    /** With the blanks filled in. */
    CaptureRule {
        enabled = enabled == null || enabled;
        method = method == null ? "" : method.toUpperCase(Locale.ROOT);
        urlContains = urlContains == null ? "" : urlContains;
        delayMs = delayMs == null ? 0 : delayMs;
        bytesPerSecond = bytesPerSecond == null ? 0L : bytesPerSecond;
        status = status == null ? 200 : status;
        contentType = contentType == null ? "" : contentType;
        body = body == null ? "" : body;
        failure = failure == null ? Failure.TIMEOUT : failure;
    }

    /** What a call that the rule changed is marked with. */
    String label() {
        String label = switch (outcome) {
            case MOCK -> "Mocked " + status;
            case FAIL -> switch (failure) {
                case TIMEOUT -> "Timed out";
                case OFFLINE -> "Offline";
                case RESET -> "Connection reset";
            };
            case PASS -> bytesPerSecond > 0 ? "Slow network" : "Delayed";
        };
        return delayMs > 0 && outcome != Outcome.PASS ? label + " after " + seconds() : label;
    }

    private String seconds() {
        return delayMs % 1000 == 0 ? delayMs / 1000 + " s" : String.format(Locale.ROOT, "%.1f s", delayMs / 1000.0);
    }

    /** As the phone library reads it. */
    Map<String, Object> forApp() {
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("label", label());
        rule.put("method", method);
        rule.put("urlContains", urlContains);
        rule.put("delayMs", delayMs);
        rule.put("bytesPerSecond", bytesPerSecond);
        rule.put("outcome", outcome.name().toLowerCase(Locale.ROOT));
        rule.put("status", status);
        rule.put("contentType", contentType);
        rule.put("body", body);
        rule.put("failure", failure.name().toLowerCase(Locale.ROOT));
        return rule;
    }
}
