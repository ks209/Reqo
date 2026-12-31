package com.reqo.request.send;

import com.reqo.common.security.CredentialNames;
import com.reqo.request.send.SendResult.Header;
import java.io.IOException;
import java.net.ConnectException;
import java.net.CookieHandler;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.channels.UnresolvedAddressException;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import javax.net.ssl.SSLException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** Sends a built request and waits for the whole response, within a time and a size limit. */
@Component
public class HttpSender {

    static final int MAX_BODY_BYTES = 5 * 1024 * 1024;
    static final int MAX_REDIRECTS = 10;

    private final HttpClient client;
    private final Duration timeout;
    private final Map<String, Exchange> running = new ConcurrentHashMap<>();

    HttpSender(HttpClient client, SendProperties properties) {
        this.client = client;
        this.timeout = properties.timeout();
    }

    /**
     * A response, and the address that gave it, which differs from the request's after a redirect.
     *
     * @param stoppedBy null when the body came to its end, else "CANCEL" or "TIME_LIMIT", which ended it early
     */
    record Answer(SendResult.Response response, URI url, String stoppedBy) {}

    private static final int PROGRESS_BYTES = 64 * 1024;

    /** What has arrived of a response that is still coming in, such as an event stream: its last 64 KB. */
    public record Progress(int status, String contentType, String body, long sizeBytes) {}

    /**
     * @param sendId        names the exchange so that {@link #cancel} can stop it, or null
     * @param stopped       whether to give up before starting, for a stop that came too early for {@link #cancel}
     * @param timeoutLimit  the limit for the whole exchange, redirects included, or null for the default
     * @param secretHeader  another header that carries a credential, such as an API key's, or null
     * @param secrets       finds secrets in the values of headers
     * @param cookies       a jar that gives and keeps cookies at every hop, or null
     */
    Answer send(HttpRequest request, String sendId, BooleanSupplier stopped, boolean followRedirects,
            Duration timeoutLimit, String secretHeader, Redactor secrets, CookieHandler cookies) {
        Duration limit = timeoutLimit == null ? timeout : timeoutLimit;
        Exchange exchange = new Exchange();
        if (sendId != null && running.putIfAbsent(sendId, exchange) != null) {
            throw new SendException("ALREADY_SENDING", "This request is already being sent.");
        }
        long started = System.nanoTime();
        long deadline = started + limit.toNanos();
        try {
            if (stopped.getAsBoolean()) {
                throw cancelled();
            }
            HttpRequest current = request;
            for (int hop = 0; ; hop++) {
                current = withCookies(current, cookies);
                HttpResponse<CappedBody> response = exchange(current, exchange, deadline, limit);
                keepCookies(response, cookies);
                URI next = followRedirects ? redirectTarget(response) : null;
                if (next == null) {
                    return new Answer(toResponse(response, (System.nanoTime() - started) / 1_000_000), current.uri(),
                            response.body().stopped() ? exchange.stoppedBy() : null);
                }
                if (hop == MAX_REDIRECTS) {
                    throw new SendException("TOO_MANY_REDIRECTS",
                            "The server redirected more than " + MAX_REDIRECTS + " times.");
                }
                current = redirect(current, response.statusCode(), next, secretHeader, secrets);
            }
        } finally {
            if (sendId != null) {
                running.remove(sendId, exchange);
            }
        }
    }

    /** What has arrived of a response that is still coming in, or null when none has started to. */
    Progress progress(String sendId) {
        Exchange exchange = running.get(sendId);
        return exchange == null ? null : exchange.progress();
    }

    /**
     * Stops an exchange that is still waiting. A response whose body is still coming in keeps what has arrived.
     * Returns whether there was one.
     */
    boolean cancel(String sendId) {
        Exchange exchange = running.get(sendId);
        if (exchange == null) {
            return false;
        }
        exchange.cancel();
        return true;
    }

    private HttpResponse<CappedBody> exchange(HttpRequest request, Exchange exchange, long deadline, Duration limit) {
        exchange.nextHop();
        CompletableFuture<HttpResponse<CappedBody>> pending =
                client.sendAsync(request, info -> exchange.receiving(info, CappedBody.subscriber(MAX_BODY_BYTES)));
        if (!exchange.start(pending)) {
            throw cancelled();
        }
        try {
            long left = deadline - System.nanoTime();
            if (left <= 0) {
                throw new TimeoutException();
            }
            return pending.get(left, TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            // An event stream never ends by itself, so what came within the time limit is the answer. Any other
            // body that stalls is a failure.
            if (exchange.streaming() && exchange.finishEarly("TIME_LIMIT")) {
                try {
                    return pending.get(5, TimeUnit.SECONDS);
                } catch (InterruptedException | ExecutionException | TimeoutException | CancellationException ignored) {
                    // Falls through to the time-out.
                }
            }
            pending.cancel(true);
            throw timedOut(limit);
        } catch (CancellationException e) {
            throw cancelled();
        } catch (InterruptedException e) {
            pending.cancel(true);
            Thread.currentThread().interrupt();
            throw cancelled();
        } catch (ExecutionException e) {
            if (exchange.cancelled()) {
                throw cancelled();
            }
            throw explain(e.getCause(), request, limit);
        }
    }

    /** Adds the jar's cookies for the address, unless the request sets a Cookie header of its own. */
    private static HttpRequest withCookies(HttpRequest request, CookieHandler cookies) {
        if (cookies == null || request.headers().firstValue("Cookie").isPresent()) {
            return request;
        }
        try {
            List<String> values = cookies.get(request.uri(), Map.of()).getOrDefault("Cookie", List.of());
            if (values.isEmpty()) {
                return request;
            }
            return HttpRequest.newBuilder(request, (name, value) -> true).header("Cookie", String.join("; ", values))
                    .build();
        } catch (IOException e) {
            return request;
        }
    }

    private static void keepCookies(HttpResponse<?> response, CookieHandler cookies) {
        if (cookies == null) {
            return;
        }
        try {
            cookies.put(response.uri(), response.headers().map());
        } catch (IOException | IllegalArgumentException e) {
            // A cookie the jar cannot read is left out, as a browser would.
        }
    }

    /** Where a redirect leads, or null when the response is not one that can be followed. */
    private static URI redirectTarget(HttpResponse<CappedBody> response) {
        int status = response.statusCode();
        if (status != 301 && status != 302 && status != 303 && status != 307 && status != 308) {
            return null;
        }
        String location = response.headers().firstValue("Location").orElse(null);
        if (location == null || location.isBlank()) {
            return null;
        }
        try {
            URI target = response.uri().resolve(location.strip());
            String scheme = target.getScheme() == null ? "" : target.getScheme().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) {
                throw new SendException("INVALID_REDIRECT", "The server redirected to " + location + ", which is not "
                        + "an http or https address.");
            }
            if (target.getHost() == null) {
                // Such as a name with an underscore, which Java cannot send to.
                throw new SendException("INVALID_REDIRECT", "The server redirected to " + location
                        + ", which has no valid host name.");
            }
            return target;
        } catch (IllegalArgumentException e) {
            throw new SendException("INVALID_REDIRECT", "The server redirected to an address that is not valid: "
                    + location);
        }
    }

    /**
     * The request for the next hop. As browsers do, 303, and 301 or 302 after a POST, become a GET without a body.
     * Credentials go only to the same origin, and never from https down to http.
     */
    private static HttpRequest redirect(HttpRequest previous, int status, URI next, String secretHeader,
            Redactor secrets) {
        boolean sameOrigin = origin(previous.uri()).equals(origin(next));
        boolean downgrade = "https".equalsIgnoreCase(previous.uri().getScheme())
                && "http".equalsIgnoreCase(next.getScheme());
        boolean keepCredentials = sameOrigin && !downgrade;
        boolean toGet = status == 303 || ((status == 301 || status == 302) && previous.method().equals("POST"));
        HttpRequest.Builder builder = HttpRequest.newBuilder(previous, (name, value) -> {
            String lower = name.toLowerCase(Locale.ROOT);
            if (toGet && (lower.equals("content-type") || lower.equals("content-length"))) {
                return false;
            }
            return keepCredentials || !(CredentialNames.matches(name)
                    || lower.equalsIgnoreCase(secretHeader) || secrets.contains(value));
        }).uri(next);
        if (toGet) {
            builder.method(previous.method().equals("HEAD") ? "HEAD" : "GET", HttpRequest.BodyPublishers.noBody());
        }
        return builder.build();
    }

    private static String origin(URI uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        int port = uri.getPort() != -1 ? uri.getPort() : scheme.equals("https") ? 443 : 80;
        return scheme + "://" + (uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT)) + ":" + port;
    }

    private static SendResult.Response toResponse(HttpResponse<CappedBody> response, long durationMs) {
        List<Header> headers = response.headers().map().entrySet().stream()
                .flatMap(entry -> entry.getValue().stream().map(value -> new Header(entry.getKey(), value)))
                .toList();
        String contentType = response.headers().firstValue("Content-Type").orElse(null);
        HttpStatus known = HttpStatus.resolve(response.statusCode());
        CappedBody body = response.body();
        return new SendResult.Response(response.statusCode(), known == null ? "" : known.getReasonPhrase(), headers,
                contentType, BodyDecoder.decode(body, contentType), body.truncated(), body.bytes().length, durationMs);
    }

    private SendException explain(Throwable cause, HttpRequest request, Duration limit) {
        String host = request.uri().getAuthority();
        if (cause instanceof HttpConnectTimeoutException) {
            return new SendException("TIMEOUT", "Could not connect to " + host + " within "
                    + HttpClientConfig.CONNECT_TIMEOUT.toSeconds() + " seconds.");
        }
        if (cause instanceof HttpTimeoutException) {
            return timedOut(limit);
        }
        if (hasCause(cause, UnresolvedAddressException.class)) {
            return new SendException("HOST_NOT_FOUND", "The host " + request.uri().getHost() + " could not be found.");
        }
        if (cause instanceof ConnectException) {
            return new SendException("CONNECTION_REFUSED",
                    "Could not connect to " + host + ". Check that the server is running and the port is right.");
        }
        if (cause instanceof SSLException) {
            return new SendException("TLS_ERROR", "A secure connection failed: " + cause.getMessage());
        }
        if (cause instanceof IOException) {
            return new SendException("NETWORK_ERROR", "The connection to " + host + " failed: " + cause.getMessage());
        }
        throw new IllegalStateException("Unexpected failure while sending a request", cause);
    }

    private static SendException timedOut(Duration limit) {
        long seconds = limit.toSeconds();
        return new SendException("TIMEOUT", "No complete response arrived within " + seconds
                + (seconds == 1 ? " second." : " seconds."));
    }

    private static SendException cancelled() {
        return new SendException("CANCELLED", "The request was cancelled.");
    }

    private static boolean hasCause(Throwable error, Class<? extends Throwable> type) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (type.isInstance(current)) {
                return true;
            }
        }
        return false;
    }

    /** One send, which a cancel can stop between hops as well as while waiting. */
    private static final class Exchange {

        private CompletableFuture<?> pending;
        private boolean cancelled;
        private HttpResponse.ResponseInfo info;
        private CappedBody.Subscriber body;
        private String stoppedBy;

        synchronized void nextHop() {
            info = null;
            body = null;
        }

        synchronized CappedBody.Subscriber receiving(HttpResponse.ResponseInfo arrived, CappedBody.Subscriber next) {
            info = arrived;
            body = next;
            return next;
        }

        synchronized Progress progress() {
            if (info == null) {
                return null;
            }
            String contentType = info.headers().firstValue("Content-Type").orElse(null);
            byte[] bytes = body.snapshot();
            // Only the end is shown while it arrives, so asking often stays cheap.
            byte[] tail = bytes.length <= PROGRESS_BYTES ? bytes
                    : java.util.Arrays.copyOfRange(bytes, bytes.length - PROGRESS_BYTES, bytes.length);
            return new Progress(info.statusCode(), contentType,
                    BodyDecoder.decode(new CappedBody(tail, true, false), contentType), bytes.length);
        }

        /** Ends a body that is coming in with what has arrived. Returns false when there is none. */
        synchronized boolean finishEarly(String reason) {
            if (body == null || !body.finishEarly()) {
                return false;
            }
            stoppedBy = reason;
            return true;
        }

        synchronized boolean streaming() {
            return info != null && info.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT)
                    .startsWith("text/event-stream");
        }

        synchronized String stoppedBy() {
            return stoppedBy;
        }

        synchronized boolean start(CompletableFuture<?> next) {
            if (cancelled) {
                next.cancel(true);
                return false;
            }
            pending = next;
            return true;
        }

        synchronized void cancel() {
            if (finishEarly("CANCEL")) {
                return;
            }
            cancelled = true;
            if (pending != null) {
                pending.cancel(true);
            }
        }

        synchronized boolean cancelled() {
            return cancelled;
        }
    }
}
