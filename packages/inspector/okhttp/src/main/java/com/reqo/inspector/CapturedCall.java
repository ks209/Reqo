package com.reqo.inspector;

import okhttp3.Headers;
import okhttp3.Request;
import okhttp3.Response;

/** One finished call, with a response or an error. */
final class CapturedCall {

    private final String method;
    private final String url;
    private final Headers requestHeaders;
    private final CapturedBody requestBody;
    private final long startedAt;
    private final int status; // 0 without a response
    private final String reason;
    private final Headers responseHeaders;
    private final CapturedBody responseBody;
    private final String error;
    private final long durationMs;
    private String ref;
    private String rule;
    private boolean replayed;
    private String socket;

    /** A call through OkHttp. */
    CapturedCall(Request request, CapturedBody requestBody, long startedAt, Response response,
            CapturedBody responseBody, String error, long durationMs) {
        this(request.method(), request.url().toString(), request.headers(), requestBody, startedAt,
                response == null ? 0 : response.code(), response == null ? null : response.message(),
                response == null ? null : response.headers(), responseBody, error, durationMs);
    }

    /**
     * @param status          0 without a response
     * @param responseHeaders null without a response
     */
    CapturedCall(String method, String url, Headers requestHeaders, CapturedBody requestBody, long startedAt, int status,
            String reason, Headers responseHeaders, CapturedBody responseBody, String error, long durationMs) {
        this.method = method;
        this.url = url;
        this.requestHeaders = requestHeaders;
        this.requestBody = requestBody;
        this.startedAt = startedAt;
        this.status = status;
        this.reason = reason;
        this.responseHeaders = responseHeaders;
        this.responseBody = responseBody;
        this.error = error;
        this.durationMs = durationMs;
    }

    /**
     * @param ref      how the computer names the call, to make it again; null when it cannot be made again
     * @param rule     the label of the rule that changed the call, or null
     * @param replayed whether the computer asked for the call
     */
    CapturedCall marked(String ref, String rule, boolean replayed) {
        this.ref = ref;
        this.rule = rule;
        this.replayed = replayed;
        return this;
    }

    /** @param socket how the app names the WebSocket that this call opened, or null */
    CapturedCall socket(String socket) {
        this.socket = socket;
        return this;
    }

    String toJson() {
        Json json = new Json();
        json.beginObject();
        json.field("method", method);
        json.field("url", url);
        json.field("startedAt", startedAt);
        json.field("durationMs", durationMs);
        headers(json, "requestHeaders", requestHeaders);
        body(json, "requestBody", requestBody);
        if (responseHeaders != null) {
            json.field("status", status);
            json.field("reason", reason == null ? "" : reason);
            headers(json, "responseHeaders", responseHeaders);
            body(json, "responseBody", responseBody);
        }
        json.field("error", error);
        json.field("ref", ref);
        json.field("rule", rule);
        json.field("replayed", replayed);
        if (socket != null) {
            json.field("socket", socket);
        }
        json.endObject();
        return json.toString();
    }

    private static void headers(Json json, String name, Headers headers) {
        json.name(name);
        json.beginArray();
        for (int i = 0; i < headers.size(); i++) {
            json.beginObject();
            json.field("name", headers.name(i));
            json.field("value", headers.value(i));
            json.endObject();
        }
        json.endArray();
    }

    private static void body(Json json, String name, CapturedBody body) {
        if (body != null) {
            json.name(name);
            body.writeTo(json);
        }
    }
}
