package com.reqo.inspector;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import okhttp3.MediaType;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * What the computer asked to do with some calls: answer them itself, slow them down or make them fail. They hold only
 * while that computer is connected, so that an app is never left changed once Reqo is gone.
 */
final class Rules {

    static final int MAX_RULES = 50;
    private static final int MAX_DELAY_MS = 120_000;

    /** One rule. Text is limited by what the computer accepts, and again here. */
    static final class Rule {
        final String label;
        final String method; // null for any
        final String urlContains;
        final int delayMs;
        final long bytesPerSecond; // 0 for no limit
        final String outcome; // "pass", "mock" or "fail"
        final int status;
        final String contentType;
        final String body;
        final String failure; // "timeout", "offline" or "reset"

        Rule(Map<?, ?> rule) {
            label = text(rule, "label", "Reqo rule", 100);
            String wanted = text(rule, "method", "", 20).toUpperCase(Locale.ROOT);
            method = wanted.isEmpty() ? null : wanted;
            urlContains = text(rule, "urlContains", "", 2000);
            delayMs = (int) Math.min(MAX_DELAY_MS, Math.max(0, number(rule, "delayMs")));
            bytesPerSecond = Math.max(0, number(rule, "bytesPerSecond"));
            outcome = text(rule, "outcome", "pass", 10);
            int code = (int) number(rule, "status");
            status = code >= 100 && code <= 599 ? code : 200;
            contentType = text(rule, "contentType", "", 200);
            body = text(rule, "body", "", 1_000_000);
            failure = text(rule, "failure", "timeout", 10);
        }

        boolean matches(Request request) {
            return (method == null || method.equals(request.method())) && request.url().toString().contains(urlContains);
        }

        /** Waits as long as the rule says, giving up when the call is canceled. */
        void delay() throws IOException {
            if (delayMs == 0) {
                return;
            }
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new InterruptedIOException("Canceled while Reqo delayed the call");
            }
        }

        /** The failure the rule asks for, as the app would see it from a real network. */
        IOException failure(Request request) {
            if (failure.equals("offline")) {
                return new UnknownHostException("Unable to resolve host \"" + request.url().host()
                        + "\": No address associated with hostname (made up by Reqo)");
            }
            if (failure.equals("reset")) {
                return new IOException("Connection reset (made up by Reqo)");
            }
            return new SocketTimeoutException("timeout (made up by Reqo)");
        }

        /** The response the rule gives instead of the network's. */
        Response mock(Request request) {
            MediaType type = contentType.isEmpty() ? null : MediaType.parse(contentType);
            Response.Builder response = new Response.Builder()
                    .request(request)
                    .protocol(Protocol.HTTP_1_1)
                    .code(status)
                    .message(reason(status))
                    .body(ResponseBody.create(body, type))
                    .sentRequestAtMillis(System.currentTimeMillis())
                    .receivedResponseAtMillis(System.currentTimeMillis());
            if (type != null) {
                response.header("Content-Type", type.toString());
            }
            return response.build();
        }
    }

    private volatile List<Rule> rules = Collections.emptyList();

    /** The first rule for this request, or null. */
    Rule match(Request request) {
        for (Rule rule : rules) {
            if (rule.matches(request)) {
                return rule;
            }
        }
        return null;
    }

    /** Replaces the rules with the computer's: a list of objects. Anything else clears them. */
    void replace(Object list) {
        List<Rule> next = new ArrayList<>();
        if (list instanceof List<?>) {
            for (Object rule : (List<?>) list) {
                if (rule instanceof Map<?, ?> && next.size() < MAX_RULES) {
                    next.add(new Rule((Map<?, ?>) rule));
                }
            }
        }
        rules = Collections.unmodifiableList(next);
    }

    void clear() {
        rules = Collections.emptyList();
    }

    private static String text(Map<?, ?> rule, String name, String otherwise, int max) {
        Object value = rule.get(name);
        if (!(value instanceof String)) {
            return otherwise;
        }
        String text = (String) value;
        return text.length() > max ? text.substring(0, max) : text;
    }

    private static long number(Map<?, ?> rule, String name) {
        Object value = rule.get(name);
        return value instanceof Double && !((Double) value).isNaN() && !((Double) value).isInfinite()
                ? ((Double) value).longValue() : 0;
    }

    private static final int[] STATUSES = {200, 201, 204, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504};
    private static final String[] REASONS = {"OK", "Created", "No Content", "Bad Request", "Unauthorized", "Forbidden",
            "Not Found", "Conflict", "Unprocessable Entity", "Too Many Requests", "Internal Server Error", "Bad Gateway",
            "Service Unavailable", "Gateway Timeout"};

    private static String reason(int status) {
        int at = java.util.Arrays.binarySearch(STATUSES, status);
        return at >= 0 ? REASONS[at] : "";
    }
}
