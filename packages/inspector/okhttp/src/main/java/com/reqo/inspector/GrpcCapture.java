package com.reqo.inspector;

import io.grpc.CallOptions;
import io.grpc.Channel;
import io.grpc.ClientCall;
import io.grpc.ClientInterceptor;
import io.grpc.ForwardingClientCall;
import io.grpc.ForwardingClientCallListener;
import io.grpc.Metadata;
import io.grpc.MethodDescriptor;
import io.grpc.Status;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import okhttp3.Headers;
import okhttp3.MediaType;

/**
 * Copies each gRPC call while it passes: its messages, as JSON when the app has protobuf's JSON printer and as text
 * otherwise, its metadata, and its status. It never changes a call.
 */
final class GrpcCapture implements ClientInterceptor {

    private static final int MAX_CHARS = CapturedBody.MAX_BYTES;

    private final Connection connection;

    GrpcCapture(Connection connection) {
        this.connection = connection;
    }

    @Override
    public <Q, R> ClientCall<Q, R> interceptCall(MethodDescriptor<Q, R> method, CallOptions options, Channel next) {
        String url = "grpc://" + next.authority() + "/" + method.getFullMethodName();
        return new ForwardingClientCall.SimpleForwardingClientCall<Q, R>(next.newCall(method, options)) {
            private final Messages sent = new Messages();
            private final Messages received = new Messages();
            private long startedAt;
            private long start;
            private Headers requestHeaders = Headers.of();
            private volatile Headers responseHeaders;

            @Override
            public void start(Listener<R> listener, Metadata headers) {
                startedAt = System.currentTimeMillis();
                start = System.nanoTime();
                requestHeaders = headers(headers).build();
                super.start(new ForwardingClientCallListener.SimpleForwardingClientCallListener<R>(listener) {
                    @Override
                    public void onHeaders(Metadata headers) {
                        responseHeaders = headers(headers).build();
                        super.onHeaders(headers);
                    }

                    @Override
                    public void onMessage(R message) {
                        received.add(message);
                        super.onMessage(message);
                    }

                    @Override
                    public void onClose(Status status, Metadata trailers) {
                        try {
                            finish(status, trailers);
                        } catch (RuntimeException e) {
                            // Capturing must never break the app's call.
                        }
                        super.onClose(status, trailers);
                    }
                }, headers);
            }

            @Override
            public void sendMessage(Q message) {
                sent.add(message);
                super.sendMessage(message);
            }

            private void finish(Status status, Metadata trailers) {
                long durationMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
                // Without headers or trailers, a status that says the server could not be reached, or that comes with a
                // cause, was made on this side, such as without a connection: then there is no response.
                Status.Code code = status.getCode();
                boolean local = code == Status.Code.UNAVAILABLE || code == Status.Code.DEADLINE_EXCEEDED
                        || code == Status.Code.CANCELLED || status.getCause() != null;
                boolean answered = responseHeaders != null || !trailers.keys().isEmpty() || !local;
                CapturedBody request = sent.body();
                if (!answered) {
                    String error = status.getCode() + (status.getDescription() == null ? "" : ": " + status.getDescription());
                    connection.send(new CapturedCall("GRPC", url, requestHeaders, request, startedAt, 0, null, null, null,
                            error, durationMs));
                    return;
                }
                Headers.Builder response = new Headers.Builder();
                if (responseHeaders != null) {
                    response.addAll(responseHeaders);
                }
                response.addAll(headers(trailers).build());
                response.set("grpc-status", Integer.toString(status.getCode().value()));
                if (status.getDescription() != null) {
                    response.set("grpc-message", oneLine(status.getDescription()));
                }
                connection.send(new CapturedCall("GRPC", url, requestHeaders, request, startedAt,
                        httpStatus(status.getCode()), status.getCode().name(), response.build(), received.body(), null,
                        durationMs));
            }
        };
    }

    /** The messages of one direction, as text. */
    private static final class Messages {
        private final List<String> texts = new ArrayList<>();
        private boolean json = true;
        private int chars;
        private int count; // also those left out, past the most kept

        synchronized void add(Object message) {
            count++;
            if (chars >= MAX_CHARS) {
                return;
            }
            String asJson = Printer.json(message);
            json &= asJson != null;
            String text = asJson != null ? asJson : String.valueOf(message);
            texts.add(text);
            chars += text.length();
        }

        private String join(String between) {
            StringBuilder out = new StringBuilder();
            for (String text : texts) {
                out.append(out.length() == 0 ? "" : between).append(text);
            }
            return out.toString();
        }

        /** Null when there was no message. */
        synchronized CapturedBody body() {
            if (count == 0) {
                return null;
            }
            String text;
            if (json && texts.size() == 1 && count == 1) {
                text = texts.get(0);
            } else if (json) {
                text = "[\n" + join(",\n") + "\n]";
            } else {
                text = join("\n\n");
            }
            CapturedBody body = new CapturedBody(MediaType.parse(json ? "application/json" : "text/plain; charset=utf-8"),
                    Headers.of());
            byte[] bytes = text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            body.add(bytes, 0, bytes.length);
            return body;
        }
    }

    /** Protobuf's JSON printer, found when the app has it, without the library depending on it. */
    private static final class Printer {
        private static final Object PRINTER;
        private static final Method PRINT;
        private static final Class<?> MESSAGE;

        static {
            Object printer = null;
            Method print = null;
            Class<?> message = null;
            try {
                message = Class.forName("com.google.protobuf.MessageOrBuilder");
                Class<?> format = Class.forName("com.google.protobuf.util.JsonFormat");
                printer = format.getMethod("printer").invoke(null);
                print = printer.getClass().getMethod("print", message);
            } catch (ReflectiveOperationException | RuntimeException | LinkageError notThere) {
                printer = null;
            }
            PRINTER = printer;
            PRINT = print;
            MESSAGE = message;
        }

        static String json(Object message) {
            if (PRINTER == null || !MESSAGE.isInstance(message)) {
                return null;
            }
            try {
                return (String) PRINT.invoke(PRINTER, message);
            } catch (ReflectiveOperationException | RuntimeException e) {
                return null;
            }
        }
    }

    /** The text metadata. Binary values, whose names end in -bin, are left out. */
    private static Headers.Builder headers(Metadata metadata) {
        Headers.Builder headers = new Headers.Builder();
        if (metadata == null) {
            return headers;
        }
        for (String name : metadata.keys()) {
            if (name.endsWith(Metadata.BINARY_HEADER_SUFFIX)) {
                continue;
            }
            Iterable<String> values = metadata.getAll(Metadata.Key.of(name, Metadata.ASCII_STRING_MARSHALLER));
            if (values != null) {
                for (String value : values) {
                    headers.addUnsafeNonAscii(name, value);
                }
            }
        }
        return headers;
    }

    private static String oneLine(String text) {
        return text.replace('\n', ' ').replace('\r', ' ');
    }

    /** The HTTP status that means the same, as gRPC's own gateway maps them, so that Reqo can show it like any other. */
    static int httpStatus(Status.Code code) {
        switch (code) {
            case OK: return 200;
            case CANCELLED: return 499;
            case INVALID_ARGUMENT: case FAILED_PRECONDITION: case OUT_OF_RANGE: return 400;
            case DEADLINE_EXCEEDED: return 504;
            case NOT_FOUND: return 404;
            case ALREADY_EXISTS: case ABORTED: return 409;
            case PERMISSION_DENIED: return 403;
            case UNAUTHENTICATED: return 401;
            case RESOURCE_EXHAUSTED: return 429;
            case UNIMPLEMENTED: return 501;
            case UNAVAILABLE: return 503;
            default: return 500;
        }
    }
}
