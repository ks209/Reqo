package com.reqo.inspector;

import java.io.IOException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.Interceptor;
import okhttp3.MediaType;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.Buffer;
import okio.BufferedSink;
import okio.BufferedSource;
import okio.ForwardingSink;
import okio.ForwardingSource;
import okio.Okio;
import okio.Throttler;

/**
 * Copies each call while it passes. Bodies are copied as the app sends and reads them, never read ahead, so streaming,
 * large downloads and the app's own error handling work as without it.
 */
final class CaptureInterceptor implements Interceptor {

    private final Connection connection;

    CaptureInterceptor(Connection connection) {
        this.connection = connection;
    }

    @Override
    public Response intercept(Chain chain) throws IOException {
        Request request = chain.request();
        Rules.Rule rule = connection.rules().match(request);
        boolean replayed = connection.replays().isReplay(chain.call());
        String ref = connection.replays().remember(chain.call());
        String label = rule == null ? null : rule.label;
        RequestBody body = request.body();
        CapturedBody sent = body == null ? null : new CapturedBody(body.contentType(), request.headers());
        Request forwarded = body == null
                ? request
                : request.newBuilder().method(request.method(), new CopiedRequestBody(body, sent)).build();

        long startedAt = System.currentTimeMillis();
        long start = System.nanoTime();
        Response response;
        try {
            if (rule != null) {
                rule.delay();
                if (rule.outcome.equals("fail")) {
                    throw rule.failure(request);
                }
            }
            if (rule != null && rule.outcome.equals("mock")) {
                writeAway(forwarded.body()); // The app sends nothing, but the body it would send is captured.
                response = rule.mock(request);
            } else {
                response = chain.proceed(forwarded);
            }
        } catch (IOException | RuntimeException e) {
            connection.send(new CapturedCall(request, sent, startedAt, null, null, describe(e), since(start))
                    .marked(ref, label, replayed));
            throw e;
        }

        ResponseBody responseBody = response.body();
        if (responseBody == null || response.code() == 101) { // 101 hands the connection over to a WebSocket
            SocketCapture.Tag socket = request.tag(SocketCapture.Tag.class);
            connection.send(new CapturedCall(request, sent, startedAt, response, null, null, since(start))
                    .marked(ref, label, replayed).socket(socket == null ? null : socket.id));
            return response;
        }
        if (rule != null && rule.bytesPerSecond > 0) {
            Throttler throttler = new Throttler();
            // In small steps, as a slow network gives them, rather than a burst and then a wait.
            long step = Math.max(1, Math.min(8192, rule.bytesPerSecond / 10));
            throttler.bytesPerSecond(rule.bytesPerSecond, step, Math.max(step, Math.min(65536, rule.bytesPerSecond / 4)));
            responseBody = ResponseBody.create(Okio.buffer(throttler.source(responseBody.source())),
                    responseBody.contentType(), responseBody.contentLength());
        }
        CapturedBody received = new CapturedBody(responseBody.contentType(), response.headers());
        AtomicBoolean done = new AtomicBoolean();
        Finish finish = error -> {
            if (done.compareAndSet(false, true)) {
                String reason = error == null ? null : describe(error);
                connection.send(new CapturedCall(request, sent, startedAt, response, received, reason, since(start))
                        .marked(ref, label, replayed));
            }
        };
        return response.newBuilder().body(new CopiedResponseBody(responseBody, received, finish)).build();
    }

    private static void writeAway(RequestBody body) throws IOException {
        if (body != null && !body.isDuplex()) {
            BufferedSink nowhere = Okio.buffer(Okio.blackhole());
            body.writeTo(nowhere);
            nowhere.flush();
        }
    }

    Connection connection() {
        return connection;
    }

    private static long since(long start) {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
    }

    private static String describe(Exception e) {
        return e.getMessage() == null ? e.getClass().getSimpleName() : e.getClass().getSimpleName() + ": " + e.getMessage();
    }

    /** Called when the app has read or closed the body, or with the reason why reading failed. */
    private interface Finish {
        void run(IOException error);
    }

    private static final class CopiedRequestBody extends RequestBody {

        private final RequestBody body;
        private final CapturedBody copy;

        CopiedRequestBody(RequestBody body, CapturedBody copy) {
            this.body = body;
            this.copy = copy;
        }

        @Override
        public MediaType contentType() {
            return body.contentType();
        }

        @Override
        public long contentLength() throws IOException {
            return body.contentLength();
        }

        @Override
        public boolean isDuplex() {
            return body.isDuplex();
        }

        @Override
        public boolean isOneShot() {
            return body.isOneShot();
        }

        @Override
        public void writeTo(BufferedSink sink) throws IOException {
            if (body.isDuplex()) {
                body.writeTo(sink); // The app keeps this sink and writes later.
                return;
            }
            copy.reset();
            BufferedSink copying = Okio.buffer(new ForwardingSink(sink) {
                @Override
                public void write(Buffer source, long byteCount) throws IOException {
                    copy.add(source, 0, byteCount);
                    super.write(source, byteCount);
                }
            });
            body.writeTo(copying);
            copying.emit();
        }
    }

    private static final class CopiedResponseBody extends ResponseBody {

        private final ResponseBody body;
        private final BufferedSource source;

        CopiedResponseBody(ResponseBody body, CapturedBody copy, Finish finish) {
            this.body = body;
            this.source = Okio.buffer(new ForwardingSource(body.source()) {
                @Override
                public long read(Buffer sink, long byteCount) throws IOException {
                    long count;
                    try {
                        count = super.read(sink, byteCount);
                    } catch (IOException e) {
                        finish.run(e);
                        throw e;
                    }
                    if (count < 0) {
                        finish.run(null);
                    } else {
                        copy.add(sink, sink.size() - count, count);
                    }
                    return count;
                }

                @Override
                public void close() throws IOException {
                    finish.run(null);
                    super.close();
                }
            });
        }

        @Override
        public MediaType contentType() {
            return body.contentType();
        }

        @Override
        public long contentLength() {
            return body.contentLength();
        }

        @Override
        public BufferedSource source() {
            return source;
        }
    }
}
