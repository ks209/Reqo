package com.reqo.inspector;

import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * Copies the messages of a WebSocket as the app sends and receives them. The app gets this in place of OkHttp's socket,
 * also in its listener, so that what it sends from there is copied too.
 */
final class SocketCapture extends WebSocketListener implements WebSocket {

    static final int MAX_TEXT = 64 * 1024;

    /** Names the socket in the handshake request, so that the captured call and its messages go together. */
    static final class Tag {
        final String id;

        Tag(String id) {
            this.id = id;
        }
    }

    private final Connection connection;
    private final String id;
    private final WebSocketListener app;
    private final AtomicBoolean ended = new AtomicBoolean();
    /** Puts the messages in order: a message is numbered before it is sent, so before any answer to it. */
    private final java.util.concurrent.atomic.AtomicLong order = new java.util.concurrent.atomic.AtomicLong();
    private volatile WebSocket real;

    SocketCapture(Connection connection, String id, WebSocketListener app) {
        this.connection = connection;
        this.id = id;
        this.app = app;
    }

    void attach(WebSocket socket) {
        if (real == null) {
            real = socket;
        }
    }

    @Override
    public Request request() {
        return real.request();
    }

    @Override
    public long queueSize() {
        return real.queueSize();
    }

    @Override
    public boolean send(String text) {
        long number = order.incrementAndGet();
        boolean sent = real.send(text);
        if (sent) {
            text(number, "sent", text);
        }
        return sent;
    }

    @Override
    public boolean send(ByteString bytes) {
        long number = order.incrementAndGet();
        boolean sent = real.send(bytes);
        if (sent) {
            binary(number, "sent", bytes);
        }
        return sent;
    }

    @Override
    public boolean close(int code, String reason) {
        return real.close(code, reason);
    }

    @Override
    public void cancel() {
        real.cancel();
    }

    @Override
    public void onOpen(WebSocket socket, Response response) {
        attach(socket);
        app.onOpen(this, response);
    }

    @Override
    public void onMessage(WebSocket socket, String text) {
        attach(socket);
        text(order.incrementAndGet(), "received", text);
        app.onMessage(this, text);
    }

    @Override
    public void onMessage(WebSocket socket, ByteString bytes) {
        attach(socket);
        binary(order.incrementAndGet(), "received", bytes);
        app.onMessage(this, bytes);
    }

    @Override
    public void onClosing(WebSocket socket, int code, String reason) {
        attach(socket);
        end("closed", code + (reason.isEmpty() ? "" : " " + reason));
        app.onClosing(this, code, reason);
    }

    @Override
    public void onClosed(WebSocket socket, int code, String reason) {
        attach(socket);
        end("closed", code + (reason.isEmpty() ? "" : " " + reason));
        app.onClosed(this, code, reason);
    }

    @Override
    public void onFailure(WebSocket socket, Throwable cause, Response response) {
        attach(socket);
        end("failed", cause.getMessage() == null ? cause.getClass().getSimpleName()
                : cause.getClass().getSimpleName() + ": " + cause.getMessage());
        app.onFailure(this, cause, response);
    }

    private void end(String how, String text) {
        if (ended.compareAndSet(false, true)) {
            frame(order.incrementAndGet(), how, text, null, text.length(), false);
        }
    }

    private void text(long number, String direction, String text) {
        boolean cut = text.length() > MAX_TEXT;
        frame(number, direction, cut ? text.substring(0, MAX_TEXT) : text, null, ByteString.encodeUtf8(text).size(), cut);
    }

    private void binary(long number, String direction, ByteString bytes) {
        boolean cut = bytes.size() > MAX_TEXT;
        frame(number, direction, null, (cut ? bytes.substring(0, MAX_TEXT) : bytes).base64(), bytes.size(), cut);
    }

    private void frame(long number, String direction, String text, String base64, long size, boolean truncated) {
        long at = System.currentTimeMillis();
        connection.send(() -> {
            Json json = new Json();
            json.beginObject();
            json.field("type", "frame");
            json.field("socket", id);
            json.field("direction", direction);
            json.field("seq", number);
            json.field("at", at);
            json.field("text", text);
            json.field("base64", base64);
            json.field("sizeBytes", size);
            json.field("truncated", truncated);
            json.endObject();
            return json.toString();
        });
    }
}
