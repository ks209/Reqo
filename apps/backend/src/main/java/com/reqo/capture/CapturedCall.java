package com.reqo.capture;

import com.reqo.request.send.SendResult;
import java.util.List;

/**
 * A call as an app reported it.
 *
 * @param id       counts up from 1 since the backend started
 * @param response null if the call failed before there was one
 * @param error    why the call failed, or null
 * @param responseImage the response body as base64, when it is a whole image of 256 KB or less, to show; else null
 * @param phone    the connection of the app that made it, to make it again there
 * @param ref      how that app names it, or null when the app cannot make it again
 * @param rule     what a rule did to it, such as "Mocked 503", or null
 * @param replayed whether it was made again from Reqo
 * @param socket   how the app names the WebSocket that this call opened, whose messages the store keeps; or null
 */
record CapturedCall(long id, String app, String method, String url, long startedAt, long durationMs,
        List<SendResult.Header> requestHeaders, Body requestBody, SendResult.Response response, String error,
        String responseImage, String phone, String ref, String rule, boolean replayed, String socket) {

    /**
     * @param text   null if the body is not text
     * @param base64 a whole image body, as newer versions of the phone library send; null otherwise
     */
    record Body(String contentType, String text, long sizeBytes, boolean truncated, String base64) {

        /** Base64 of 256 KB, the most the phone library copies. */
        static final int MAX_BASE64 = 350_000;
        private static final java.util.regex.Pattern BASE64 = java.util.regex.Pattern.compile("[A-Za-z0-9+/]*={0,2}");
        /** The images a page can show. SVG is text, so it arrives as text. */
        private static final java.util.Set<String> IMAGES = java.util.Set.of("image/png", "image/jpeg", "image/gif",
                "image/webp", "image/bmp", "image/x-icon", "image/vnd.microsoft.icon", "image/avif");

        Body(String contentType, String text, long sizeBytes, boolean truncated) {
            this(contentType, text, sizeBytes, truncated, null);
        }

        /** The image to show, or null when the body is no image, not whole, or not plain base64. */
        String image() {
            if (base64 == null || truncated || base64.length() > MAX_BASE64 || base64.length() % 4 != 0
                    || contentType == null || !BASE64.matcher(base64).matches()) {
                return null;
            }
            String type = contentType.split(";")[0].strip().toLowerCase(java.util.Locale.ROOT);
            return IMAGES.contains(type) ? base64 : null;
        }

        /** Without the base64, which is kept apart once it is checked. */
        Body withoutBase64() {
            return base64 == null ? this : new Body(contentType, text, sizeBytes, truncated, null);
        }
    }

    /** One line of the list. */
    record Summary(long id, String app, String method, String url, long startedAt, long durationMs, Integer status,
            boolean failed, String rule, boolean replayed, boolean socket) {}

    /** What an app sends. Everything in it comes from outside, so nothing is taken for granted. */
    record Message(String method, String url, long startedAt, long durationMs, List<SendResult.Header> requestHeaders,
            Body requestBody, Integer status, String reason, List<SendResult.Header> responseHeaders,
            Body responseBody, String error, String ref, String rule, Boolean replayed, String socket) {

        /** As earlier versions of the phone library send it. */
        Message(String method, String url, long startedAt, long durationMs, List<SendResult.Header> requestHeaders,
                Body requestBody, Integer status, String reason, List<SendResult.Header> responseHeaders,
                Body responseBody, String error) {
            this(method, url, startedAt, durationMs, requestHeaders, requestBody, status, reason, responseHeaders,
                    responseBody, error, null, null, null, null);
        }

        CapturedCall toCall(long id, String app, String phone) {
            Body body = responseBody == null ? new Body(null, "", 0, false) : responseBody;
            SendResult.Response response = status == null ? null : new SendResult.Response(status, orEmpty(reason),
                    headers(responseHeaders), body.contentType(), body.text(), body.truncated(), body.sizeBytes(), durationMs);
            return new CapturedCall(id, app, orEmpty(method), orEmpty(url), startedAt, durationMs,
                    headers(requestHeaders), requestBody == null ? null : requestBody.withoutBase64(), response, error,
                    status == null ? null : body.image(), phone, cut(ref, 40), cut(rule, 100), Boolean.TRUE.equals(replayed),
                    socket == null || socket.length() > 40 ? null : socket);
        }

        private static List<SendResult.Header> headers(List<SendResult.Header> headers) {
            return headers == null ? List.of() : headers.stream()
                    .filter(header -> header != null && header.name() != null)
                    .map(header -> new SendResult.Header(header.name(), orEmpty(header.value())))
                    .toList();
        }

        private static String cut(String text, int max) {
            return text == null || text.length() <= max ? text : text.substring(0, max);
        }

        private static String orEmpty(String text) {
            return text == null ? "" : text;
        }
    }

    Summary summary() {
        return new Summary(id, app, method, url, startedAt, durationMs, response == null ? null : response.status(),
                error != null, rule, replayed, socket != null);
    }

    /** Roughly how much memory it takes. */
    int size() {
        int size = 1000 + url.length();
        if (requestBody != null && requestBody.text() != null) {
            size += requestBody.text().length();
        }
        if (response != null && response.body() != null) {
            size += response.body().length();
        }
        if (responseImage != null) {
            size += responseImage.length();
        }
        return size;
    }
}
