package com.reqo.capture;

/**
 * A message of a WebSocket that an app opened, or how the socket ended.
 *
 * @param direction "sent", "received", "closed" or "failed"
 * @param seq       the message's place among the socket's messages, which can arrive out of order
 * @param at        when, in milliseconds since 1970
 * @param text      a text message, or why it ended; null for bytes
 * @param base64    the bytes of a binary message; null for text
 * @param sizeBytes the whole message's size, also when the copy was cut
 * @param truncated whether the copy was cut
 */
record Frame(String socket, String direction, Long seq, Long at, String text, String base64, Long sizeBytes, Boolean truncated) {

    private static final java.util.Set<String> DIRECTIONS = java.util.Set.of("sent", "received", "closed", "failed");
    /** Cut, as the phone library cuts at 64 KB, so that an app cannot fill the memory with one. */
    private static final int MAX_TEXT = 100_000;

    /** As the app sent it, made safe to keep: null when it cannot be read. Everything in it comes from outside. */
    Frame checked() {
        if (socket == null || socket.length() > 40 || !DIRECTIONS.contains(direction)) {
            return null;
        }
        boolean cut = (text != null && text.length() > MAX_TEXT) || (base64 != null && base64.length() > MAX_TEXT);
        return new Frame(socket, direction, seq == null ? 0 : seq, at == null ? 0 : at,
                text == null || text.length() <= MAX_TEXT ? text : text.substring(0, MAX_TEXT),
                base64 == null || base64.length() <= MAX_TEXT ? base64 : base64.substring(0, MAX_TEXT),
                sizeBytes == null ? 0 : sizeBytes, cut || Boolean.TRUE.equals(truncated));
    }

    int size() {
        return 100 + (text == null ? 0 : text.length()) + (base64 == null ? 0 : base64.length());
    }
}
