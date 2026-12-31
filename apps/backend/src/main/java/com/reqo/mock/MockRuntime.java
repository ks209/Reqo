package com.reqo.mock;

import com.reqo.mock.MockDefinition.Header;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.BindException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** The mock servers that run, each on 127.0.0.1 with a port of its own. None runs when Reqo starts. */
@Component
class MockRuntime {

    /** A request that reached a mock, and the answer. Bodies are cut at {@link #MAX_LOGGED_BODY} characters. */
    record LogEntry(long id, Instant at, String method, String path, int status, long durationMs, String matched,
            List<Header> requestHeaders, String requestBody, String responseBody) {}

    static final int MAX_LOG = 200;
    static final int MAX_LOGGED_BODY = 16_000;
    static final int MAX_REQUEST_BODY = 1_000_000;

    private static final Logger LOG = LoggerFactory.getLogger(MockRuntime.class);

    private final Map<String, Running> running = new ConcurrentHashMap<>();

    /** Chosen scenarios, by mock id. Also before a mock starts, so that it can start in one. */
    private final Map<String, String> scenarios = new ConcurrentHashMap<>();

    boolean isRunning(String id) {
        return running.containsKey(id);
    }

    String scenario(String id) {
        return scenarios.get(id);
    }

    void setScenario(String id, String scenarioId) {
        if (scenarioId == null) {
            scenarios.remove(id);
        } else {
            scenarios.put(id, scenarioId);
        }
    }

    /**
     * Starts a mock, or moves a running one to another port with its items and log.
     *
     * @throws BindException when the port is taken. A mock that ran goes on as it was.
     */
    synchronized void start(String id, int port, MockDefinition definition) throws IOException {
        Running current = running.get(id);
        if (current != null && current.port == port) {
            current.definition = definition;
            return;
        }
        // Opened before the old one closes, which goes on when the new port is taken.
        Running next = new Running(id, port, definition, current);
        next.open();
        running.put(id, next);
        if (current != null) {
            current.close();
        }
    }

    /** Gives the new definition to a running mock. Items of unchanged resources stay. */
    void update(String id, MockDefinition definition) {
        Running current = running.get(id);
        if (current != null) {
            current.definition = definition;
        }
    }

    synchronized void stop(String id) {
        Running current = running.remove(id);
        if (current != null) {
            current.close();
        }
    }

    void forget(String id) {
        stop(id);
        scenarios.remove(id);
    }

    /** False if the mock does not run. */
    boolean reset(String id) {
        Running current = running.get(id);
        if (current == null) {
            return false;
        }
        current.store.reset();
        return true;
    }

    /** The entries after the given one, oldest first. Empty if the mock does not run. */
    List<LogEntry> log(String id, long after) {
        Running current = running.get(id);
        if (current == null) {
            return List.of();
        }
        synchronized (current.log) {
            return current.log.stream().filter(entry -> entry.id() > after).toList();
        }
    }

    void clearLog(String id) {
        Running current = running.get(id);
        if (current != null) {
            synchronized (current.log) {
                current.log.clear();
            }
        }
    }

    /** What a GET of the path answers, without a network or a log entry. A mock that does not run answers from its seeds. */
    MockEngine.Reply peek(String id, MockDefinition definition, String path, String query) {
        Running current = running.get(id);
        ResourceStore store = current == null ? new ResourceStore() : current.store;
        MockDefinition used = current == null ? definition : current.definition;
        return MockEngine.answer(used, scenarios.get(id), store, new MockEngine.Request("GET", path, query, Map.of(), ""));
    }

    /** The current items of each resource, by resource id. Empty if the mock does not run. */
    Map<String, List<JsonNode>> items(String id) {
        Running current = running.get(id);
        return current == null ? Map.of() : current.store.snapshot(current.definition.resources());
    }

    @PreDestroy
    synchronized void stopAll() {
        List.copyOf(running.keySet()).forEach(this::stop);
    }

    private final class Running {
        private final String id;
        private final int port;
        private final ResourceStore store;
        private final ArrayDeque<LogEntry> log;
        private final AtomicLong logIds;
        private volatile MockDefinition definition;
        private HttpServer server;
        private ExecutorService threads;

        /** @param former the same mock at its former port, whose items and log go on, or null */
        Running(String id, int port, MockDefinition definition, Running former) {
            this.store = former == null ? new ResourceStore() : former.store;
            this.log = former == null ? new ArrayDeque<>() : former.log;
            this.logIds = former == null ? new AtomicLong() : former.logIds;
            this.id = id;
            this.port = port;
            this.definition = definition;
        }

        void open() throws IOException {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), 100);
            threads = Executors.newVirtualThreadPerTaskExecutor();
            server.setExecutor(threads);
            server.createContext("/", this::handle);
            server.start();
        }

        void close() {
            server.stop(0);
            threads.shutdownNow();
        }

        private void handle(HttpExchange exchange) throws IOException {
            long started = System.nanoTime();
            try (exchange) {
                MockDefinition current = definition;
                String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);
                String path = exchange.getRequestURI().getRawPath();
                String query = exchange.getRequestURI().getRawQuery();
                Map<String, String> headers = new TreeMap<>();
                exchange.getRequestHeaders().forEach((name, values) ->
                        headers.put(name.toLowerCase(Locale.ROOT), String.join(", ", values)));

                MockEngine.Reply reply;
                String body = "";
                if (!isLocalHost(headers.get("host"))) {
                    // Keeps web pages from reaching it through a name that they control (DNS rebinding).
                    reply = text(403, "Reqo mock servers answer only to 127.0.0.1 and localhost.");
                } else {
                    byte[] bytes = readUpTo(exchange.getRequestBody(), MAX_REQUEST_BODY + 1);
                    body = new String(bytes, StandardCharsets.UTF_8);
                    if (bytes.length > MAX_REQUEST_BODY) {
                        reply = text(413, "A mock reads request bodies of up to 1 MB.");
                    } else if (current.cors() && method.equals("OPTIONS") && headers.containsKey("access-control-request-method")) {
                        reply = new MockEngine.Reply(204, List.of(
                                new Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS"),
                                new Header("Access-Control-Allow-Headers",
                                        headers.getOrDefault("access-control-request-headers", "*")),
                                new Header("Access-Control-Max-Age", "600")), "", 0, "CORS");
                    } else {
                        reply = MockEngine.answer(current, scenarios.get(id), store,
                                new MockEngine.Request(method, path, query, headers, body));
                    }
                }
                if (reply.delayMs() > 0) {
                    Thread.sleep(reply.delayMs());
                }
                send(exchange, method, reply, current.cors());
                remember(method, query == null ? path : path + "?" + query, reply, started, headers, body);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (IOException | RuntimeException e) {
                LOG.debug("A mock request failed", e);
            }
        }

        private boolean isLocalHost(String host) {
            return host != null && (host.equals("127.0.0.1:" + port) || host.equals("localhost:" + port)
                    || host.equals("[::1]:" + port));
        }

        private void send(HttpExchange exchange, String method, MockEngine.Reply reply, boolean cors) throws IOException {
            reply.headers().forEach(header -> exchange.getResponseHeaders().add(header.name(), header.value()));
            if (cors && exchange.getResponseHeaders().getFirst("Access-Control-Allow-Origin") == null) {
                exchange.getResponseHeaders().add("Access-Control-Allow-Origin", "*");
                exchange.getResponseHeaders().add("Access-Control-Expose-Headers", "*");
            }
            byte[] bytes = reply.body().getBytes(StandardCharsets.UTF_8);
            boolean noBody = method.equals("HEAD") || reply.status() == 204 || reply.status() == 304 || reply.status() < 200;
            exchange.sendResponseHeaders(reply.status(), noBody || bytes.length == 0 ? -1 : bytes.length);
            if (!noBody && bytes.length > 0) {
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(bytes);
                }
            }
        }

        private void remember(String method, String path, MockEngine.Reply reply, long started,
                Map<String, String> headers, String body) {
            List<Header> requestHeaders = new ArrayList<>();
            headers.forEach((name, value) -> requestHeaders.add(new Header(name, value)));
            LogEntry entry = new LogEntry(logIds.incrementAndGet(), Instant.now(), method, path, reply.status(),
                    (System.nanoTime() - started) / 1_000_000, reply.matched(), requestHeaders, cut(body), cut(reply.body()));
            synchronized (log) {
                log.addLast(entry);
                while (log.size() > MAX_LOG) {
                    log.removeFirst();
                }
            }
        }
    }

    private static MockEngine.Reply text(int status, String message) {
        return new MockEngine.Reply(status, List.of(new Header("Content-Type", "text/plain; charset=utf-8")), message, 0, null);
    }

    private static String cut(String text) {
        return text.length() > MAX_LOGGED_BODY ? text.substring(0, MAX_LOGGED_BODY) : text;
    }

    private static byte[] readUpTo(InputStream in, int limit) throws IOException {
        return in.readNBytes(limit);
    }
}
