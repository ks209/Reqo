package com.reqo.request.send;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.reqo.support.ApiTest;
import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.ResultActions;

/** Sends real HTTP requests to a local server that records what it receives. */
class SendApiTest extends ApiTest {

    private record Received(String method, String uri, Headers headers, String body) {}

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private HttpServer server;
    private String base;
    private volatile Received received;

    @BeforeEach
    void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(executor);
        base = "http://127.0.0.1:" + server.getAddress().getPort();
        respond("/echo", 201, "application/json", "{\"id\":12345678901234567890}".getBytes(StandardCharsets.UTF_8));
        server.start();
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
        executor.shutdownNow();
    }

    @ParameterizedTest
    @ValueSource(strings = {"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"})
    void sendsEveryMethodAndDescribesTheResponse(String method) throws Exception {
        send("null", "{\"method\":\"" + method + "\",\"url\":\"" + base + "/echo\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error").isEmpty())
                .andExpect(jsonPath("$.response.status").value(201))
                .andExpect(jsonPath("$.response.reason").value("Created"))
                .andExpect(jsonPath("$.response.contentType").value("application/json"))
                .andExpect(jsonPath("$.response.body").value("{\"id\":12345678901234567890}"))
                .andExpect(jsonPath("$.response.sizeBytes").value(27))
                .andExpect(jsonPath("$.response.durationMs").isNumber());
        assertThat(received.method()).isEqualTo(method);
    }

    @Test
    void showsAResponseToHeadWithoutABody() throws Exception {
        send("null", "{\"method\":\"HEAD\",\"url\":\"" + base + "/echo\"}")
                .andExpect(jsonPath("$.response.status").value(201))
                .andExpect(jsonPath("$.response.body").value(""));
        assertThat(received.method()).isEqualTo("HEAD");
    }

    @Test
    void replacesVariablesEverywhereAndSkipsDisabledRows() throws Exception {
        String environment = createdId("/api/projects/" + newProject() + "/environments", """
                {"name":"Local","variables":[
                  {"name":"baseUrl","value":"%s","secret":false},
                  {"name":"token","value":"tok/en","secret":true},
                  {"name":"orderId","value":"42","secret":false}]}""".formatted(base));

        send('"' + environment + '"', """
                {"method":"POST","url":"{{baseUrl}}/echo",
                 "params":[{"name":"id","value":"{{orderId}}","enabled":true},{"name":"off","value":"{{nope}}","enabled":false}],
                 "headers":[{"name":"X-Order","value":"{{orderId}}","enabled":true},{"name":"","value":"x","enabled":true}],
                 "auth":{"type":"BEARER","token":"{{token}}"},
                 "body":{"type":"JSON","text":"{\\"order\\": {{orderId}}}"}}""")
                .andExpect(jsonPath("$.url").value(base + "/echo?id=42"))
                .andExpect(jsonPath("$.response.status").value(201));

        assertThat(received.uri()).isEqualTo("/echo?id=42");
        assertThat(received.headers().getFirst("X-Order")).isEqualTo("42");
        assertThat(received.headers().getFirst("Authorization")).isEqualTo("Bearer tok/en");
        assertThat(received.headers().getFirst("Content-Type")).isEqualTo("application/json");
        assertThat(received.body()).isEqualTo("{\"order\": 42}");
    }

    @Test
    void namesEveryUnknownVariableWithoutSending() throws Exception {
        send("null", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/a\",\"headers\":[{\"name\":\"A\",\"value\":\"{{token}}\",\"enabled\":true}]}")
                .andExpect(jsonPath("$.response").isEmpty())
                .andExpect(jsonPath("$.error.code").value("UNKNOWN_VARIABLES"))
                .andExpect(jsonPath("$.error.message", containsString("baseUrl, token")));
    }

    @Test
    void appliesBasicAndApiKeyAuthentication() throws Exception {
        String url = "\"method\":\"GET\",\"url\":\"" + base + "/echo\"";

        send("null", "{" + url + ",\"headers\":[{\"name\":\"authorization\",\"value\":\"typed\",\"enabled\":true}],"
                + "\"auth\":{\"type\":\"BASIC\",\"username\":\"u\",\"password\":\"p:w\"}}");
        assertThat(received.headers().get("Authorization"))
                .containsExactly("Basic " + Base64.getEncoder().encodeToString("u:p:w".getBytes()));

        send("null", "{" + url + ",\"auth\":{\"type\":\"API_KEY\",\"keyName\":\"X-Key\",\"keyValue\":\"k\"}}");
        assertThat(received.headers().getFirst("X-Key")).isEqualTo("k");

        send("null", "{" + url + ",\"auth\":{\"type\":\"API_KEY\",\"keyName\":\"key\",\"keyValue\":\"a b\",\"keyIn\":\"QUERY\"}}");
        assertThat(received.uri()).isEqualTo("/echo?key=a%20b");
    }

    @Test
    void sendsForms() throws Exception {
        String fields = "\"fields\":[{\"name\":\"a\",\"value\":\"1 & 2\",\"enabled\":true},{\"name\":\"b\",\"value\":\"é\",\"enabled\":true}]";

        send("null", "{\"method\":\"POST\",\"url\":\"" + base + "/echo\",\"body\":{\"type\":\"FORM_URLENCODED\"," + fields + "}}");
        assertThat(received.headers().getFirst("Content-Type")).isEqualTo("application/x-www-form-urlencoded");
        assertThat(received.body()).isEqualTo("a=1%20%26%202&b=%C3%A9");

        send("null", "{\"method\":\"POST\",\"url\":\"" + base + "/echo\",\"body\":{\"type\":\"MULTIPART\"," + fields + "}}");
        String contentType = received.headers().getFirst("Content-Type");
        assertThat(contentType).startsWith("multipart/form-data; boundary=");
        String boundary = contentType.substring(contentType.indexOf('=') + 1);
        assertThat(received.body()).isEqualTo("--" + boundary + "\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\n1 & 2\r\n--"
                + boundary + "\r\nContent-Disposition: form-data; name=\"b\"\r\n\r\né\r\n--" + boundary + "--\r\n");
    }

    @Test
    void showsRedirectsInsteadOfFollowingThem() throws Exception {
        server.createContext("/moved", exchange -> {
            exchange.getResponseHeaders().set("Location", base + "/echo");
            exchange.sendResponseHeaders(302, -1);
            exchange.close();
        });

        send("null", get("/moved")).andExpect(jsonPath("$.response.status").value(302));
        assertThat(received).isNull();
    }

    @Test
    void followsRedirectsWhenAskedAndKeepsCredentialsOnTheSameOrigin() throws Exception {
        redirect("/moved", 302, base + "/echo");

        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/moved\",\"auth\":{\"type\":\"BEARER\",\"token\":\"t\"},"
                + "\"options\":{\"followRedirects\":true}}")
                .andExpect(jsonPath("$.response.status").value(201))
                .andExpect(jsonPath("$.url").value(base + "/echo"));
        assertThat(received.headers().getFirst("Authorization")).isEqualTo("Bearer t");
    }

    @Test
    void dropsCredentialsWhenARedirectLeavesTheOrigin() throws Exception {
        // localhost and 127.0.0.1 are different origins, though the same server.
        redirect("/away", 307, base.replace("127.0.0.1", "localhost") + "/echo");

        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/away\",\"options\":{\"followRedirects\":true},"
                + "\"headers\":[{\"name\":\"Cookie\",\"value\":\"s=1\",\"enabled\":true},"
                + "{\"name\":\"X-Plain\",\"value\":\"kept\",\"enabled\":true}],"
                + "\"auth\":{\"type\":\"API_KEY\",\"keyName\":\"X-Key\",\"keyValue\":\"k\"}}")
                .andExpect(jsonPath("$.response.status").value(201));
        assertThat(received.headers().getFirst("X-Key")).isNull();
        assertThat(received.headers().getFirst("Cookie")).isNull();
        assertThat(received.headers().getFirst("X-Plain")).isEqualTo("kept");
    }

    @Test
    void dropsHeadersNamedLikeCredentialsOrHoldingASecretWhenARedirectLeavesTheOrigin() throws Exception {
        redirect("/away", 307, base.replace("127.0.0.1", "localhost") + "/echo");
        String environment = createdId("/api/projects/" + newProject() + "/environments",
                "{\"name\":\"Local\",\"variables\":[{\"name\":\"v\",\"value\":\"hidden-value\",\"secret\":true}]}");

        send("\"" + environment + "\"", "{\"method\":\"GET\",\"url\":\"" + base + "/away\",\"options\":{\"followRedirects\":true},"
                + "\"headers\":[{\"name\":\"X-Api-Key\",\"value\":\"typed\",\"enabled\":true},"
                + "{\"name\":\"X-Custom\",\"value\":\"id {{v}}\",\"enabled\":true},"
                + "{\"name\":\"X-Plain\",\"value\":\"kept\",\"enabled\":true}]}")
                .andExpect(jsonPath("$.response.status").value(201));
        assertThat(received.headers().getFirst("X-Api-Key")).isNull();
        assertThat(received.headers().getFirst("X-Custom")).isNull();
        assertThat(received.headers().getFirst("X-Plain")).isEqualTo("kept");
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://my_service/x", "http:///x", "http://[bad/x", "ftp://a.test/x"})
    void explainsARedirectThatCannotBeFollowed(String location) throws Exception {
        redirect("/odd", 302, location);

        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/odd\",\"options\":{\"followRedirects\":true}}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value("INVALID_REDIRECT"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not json", "{\"id\":", "[]"})
    void checksOnABodyThatIsNotUsableJsonFindNothing(String body) throws Exception {
        respond("/odd-body", 200, "application/json", body.getBytes(StandardCharsets.UTF_8));

        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/odd-body\",\"checks\":["
                + "{\"source\":\"BODY\",\"path\":\"$.id\",\"operator\":\"EXISTS\",\"expected\":\"\"}]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.response.status").value(200))
                .andExpect(jsonPath("$.checks[0].passed").value(false));
    }

    @Test
    void turnsAPostIntoAGetAfterA303AndKeepsItAfterA307() throws Exception {
        redirect("/see-other", 303, base + "/echo");
        redirect("/temporary", 307, base + "/echo");
        String body = ",\"body\":{\"type\":\"TEXT\",\"text\":\"hi\"},\"options\":{\"followRedirects\":true}}";

        send("null", "{\"method\":\"POST\",\"url\":\"" + base + "/see-other\"" + body);
        assertThat(received.method()).isEqualTo("GET");
        assertThat(received.body()).isEmpty();

        send("null", "{\"method\":\"POST\",\"url\":\"" + base + "/temporary\"" + body);
        assertThat(received.method()).isEqualTo("POST");
        assertThat(received.body()).isEqualTo("hi");
    }

    @Test
    void stopsFollowingAfterTenRedirects() throws Exception {
        redirect("/loop", 302, base + "/loop");

        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/loop\",\"options\":{\"followRedirects\":true}}")
                .andExpect(jsonPath("$.error.code").value("TOO_MANY_REDIRECTS"));
    }

    @Test
    void usesTheTimeoutOfTheRequest() throws Exception {
        stall("/slow");

        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/slow\",\"options\":{\"timeoutSeconds\":1}}")
                .andExpect(jsonPath("$.error.code").value("TIMEOUT"))
                .andExpect(jsonPath("$.error.message", containsString("1 second.")));
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/slow\",\"options\":{\"timeoutSeconds\":0}}")
                .andExpect(status().isBadRequest());
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/slow\",\"options\":{\"timeoutSeconds\":301}}")
                .andExpect(status().isBadRequest());
    }

    @Test
    void cancelsASendThatIsWaiting() throws Exception {
        stall("/never");
        CompletableFuture<String> pending = CompletableFuture.supplyAsync(() -> {
            try {
                return call(POST, "/api/requests/send", "{\"environmentId\":null,\"sendId\":\"send-1\",\"definition\":"
                        + "{\"method\":\"GET\",\"url\":\"" + base + "/never\",\"options\":{\"timeoutSeconds\":20}}}")
                        .andReturn().getResponse().getContentAsString();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }, executor);
        for (int tries = 0; tries < 50 && !pending.isDone(); tries++) {
            call(POST, "/api/requests/send/send-1/cancel").andExpect(status().isNoContent());
            Thread.sleep(100);
        }
        assertThat(pending.get(5, TimeUnit.SECONDS)).contains("\"code\":\"CANCELLED\"");
        call(POST, "/api/requests/send/not%20valid/cancel").andExpect(status().isBadRequest());
    }

    @Test
    void keepsCookiesOnlyForRequestsThatAskAndClearsThem() throws Exception {
        server.createContext("/login", exchange -> {
            exchange.getResponseHeaders().add("Set-Cookie", "session=s1; Path=/; HttpOnly");
            exchange.sendResponseHeaders(204, -1);
            exchange.close();
        });
        String keep = ",\"options\":{\"keepCookies\":true}}";

        send("null", "{\"method\":\"POST\",\"url\":\"" + base + "/login\"" + keep);
        send("null", get("/echo"));
        assertThat(received.headers().getFirst("Cookie")).isNull();
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/echo\"" + keep);
        assertThat(received.headers().getFirst("Cookie")).isEqualTo("session=s1");
        // A Cookie header of the request's own wins.
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/echo\",\"headers\":[{\"name\":\"Cookie\",\"value\":\"mine=1\",\"enabled\":true}]" + keep);
        assertThat(received.headers().getFirst("Cookie")).isEqualTo("mine=1");

        call(org.springframework.http.HttpMethod.GET, "/api/cookies")
                .andExpect(jsonPath("$[0].name").value("session"))
                .andExpect(jsonPath("$[0].httpOnly").value(true));
        call(org.springframework.http.HttpMethod.DELETE, "/api/cookies").andExpect(status().isNoContent());
        call(org.springframework.http.HttpMethod.GET, "/api/cookies").andExpect(jsonPath("$.length()").value(0));
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/echo\"" + keep);
        assertThat(received.headers().getFirst("Cookie")).isNull();
    }

    @Test
    void showsAnEventStreamAsItArrivesAndKeepsItWhenStopped() throws Exception {
        server.createContext("/events", exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write("data: one\n\n".getBytes(StandardCharsets.UTF_8));
            exchange.getResponseBody().flush();
            try {
                Thread.sleep(30_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });

        // Stopped by the time limit, it keeps what came.
        send("null", get("/events")).andExpect(jsonPath("$.error").isEmpty())
                .andExpect(jsonPath("$.response.body").value("data: one\n\n"))
                .andExpect(jsonPath("$.note", containsString("time limit")));

        CompletableFuture<String> pending = CompletableFuture.supplyAsync(() -> {
            try {
                return call(POST, "/api/requests/send", "{\"environmentId\":null,\"sendId\":\"stream-1\",\"definition\":"
                        + "{\"method\":\"GET\",\"url\":\"" + base + "/events\",\"options\":{\"timeoutSeconds\":20}}}")
                        .andReturn().getResponse().getContentAsString();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }, executor);
        String progress = "";
        for (int tries = 0; tries < 50 && !progress.contains("one"); tries++) {
            Thread.sleep(100);
            progress = call(org.springframework.http.HttpMethod.GET, "/api/requests/send/stream-1/progress")
                    .andReturn().getResponse().getContentAsString();
        }
        assertThat(progress).contains("\"status\":200").contains("data: one");
        call(POST, "/api/requests/send/stream-1/cancel").andExpect(status().isNoContent());
        assertThat(pending.get(5, TimeUnit.SECONDS)).contains("Stopped by you").contains("data: one");
        call(org.springframework.http.HttpMethod.GET, "/api/requests/send/stream-1/progress").andExpect(status().isNoContent());
    }

    @Test
    void runsTheChecksOfTheRequest() throws Exception {
        String environment = createdId("/api/projects/" + newProject() + "/environments",
                "{\"name\":\"Local\",\"variables\":[{\"name\":\"created\",\"value\":\"201\",\"secret\":false}]}");

        send('"' + environment + '"', "{\"method\":\"GET\",\"url\":\"" + base + "/echo\",\"checks\":["
                + "{\"source\":\"STATUS\",\"operator\":\"EQUALS\",\"expected\":\"{{created}}\"},"
                + "{\"source\":\"BODY\",\"path\":\"$.id\",\"operator\":\"EXISTS\"},"
                + "{\"source\":\"HEADER\",\"path\":\"Content-Type\",\"operator\":\"CONTAINS\",\"expected\":\"xml\"},"
                + "{\"source\":\"BODY\",\"path\":\"id\",\"operator\":\"EXISTS\"}]}")
                .andExpect(jsonPath("$.checks.length()").value(4))
                .andExpect(jsonPath("$.checks[0].description").value("Status equals 201"))
                .andExpect(jsonPath("$.checks[0].passed").value(true))
                .andExpect(jsonPath("$.checks[1].passed").value(true))
                .andExpect(jsonPath("$.checks[2].passed").value(false))
                .andExpect(jsonPath("$.checks[2].actual").value("application/json"))
                .andExpect(jsonPath("$.checks[3].passed").value(false))
                .andExpect(jsonPath("$.checks[3].description", containsString("Start the path with $")));
    }

    @Test
    void marksBinaryBodiesAndDecodesDeclaredCharsets() throws Exception {
        respond("/image", 200, "image/png", new byte[] {(byte) 0x89, 'P', 'N', 'G', 0, 1});
        respond("/latin", 200, "text/plain; charset=ISO-8859-1", "é".getBytes(StandardCharsets.ISO_8859_1));

        send("null", get("/image"))
                .andExpect(jsonPath("$.response.body").isEmpty())
                .andExpect(jsonPath("$.response.sizeBytes").value(6));
        send("null", get("/latin")).andExpect(jsonPath("$.response.body").value("é"));
    }

    @Test
    void cutsOffHugeResponses() throws Exception {
        respond("/huge", 200, "text/plain", "a".repeat(HttpSender.MAX_BODY_BYTES + 1000).getBytes());

        send("null", get("/huge"))
                .andExpect(jsonPath("$.response.truncated").value(true))
                .andExpect(jsonPath("$.response.sizeBytes").value(HttpSender.MAX_BODY_BYTES));
    }

    @Test
    void timesOutEvenWhenTheBodyStalls() throws Exception {
        server.createContext("/stall", exchange -> {
            exchange.sendResponseHeaders(200, 100);
            exchange.getResponseBody().write('x');
            exchange.getResponseBody().flush();
            try {
                Thread.sleep(20_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });

        send("null", get("/stall"))
                .andExpect(jsonPath("$.error.code").value("TIMEOUT"))
                .andExpect(jsonPath("$.error.message", containsString("2 seconds")));
    }

    @Test
    void explainsConnectionFailures() throws Exception {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        send("null", "{\"method\":\"GET\",\"url\":\"http://127.0.0.1:" + closedPort + "\"}")
                .andExpect(jsonPath("$.error.code").value("CONNECTION_REFUSED"))
                .andExpect(jsonPath("$.error.message", containsString(":" + closedPort)));
        send("null", "{\"method\":\"GET\",\"url\":\"http://no-such-host.invalid\"}")
                .andExpect(jsonPath("$.error.code").value("HOST_NOT_FOUND"));
    }

    @Test
    void explainsHeadersThatCannotBeSent() throws Exception {
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/echo\",\"headers\":[{\"name\":\"Host\",\"value\":\"x\",\"enabled\":true}]}")
                .andExpect(jsonPath("$.error.code").value("INVALID_HEADER"));
        send("null", "{\"method\":\"GET\",\"url\":\"" + base + "/echo\",\"headers\":[{\"name\":\"X\",\"value\":\"a\\r\\nInjected: 1\",\"enabled\":true}]}")
                .andExpect(jsonPath("$.error.code").value("INVALID_HEADER"));
        assertThat(received).isNull();
    }

    private ResultActions send(String environmentId, String definition) throws Exception {
        return call(POST, "/api/requests/send",
                "{\"environmentId\":" + environmentId + ",\"definition\":" + definition + "}");
    }

    private String get(String path) {
        return "{\"method\":\"GET\",\"url\":\"" + base + path + "\"}";
    }

    private void redirect(String path, int status, String location) {
        server.createContext(path, exchange -> {
            exchange.getRequestBody().readAllBytes();
            exchange.getResponseHeaders().set("Location", location);
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
        });
    }

    private void stall(String path) {
        server.createContext(path, exchange -> {
            try {
                Thread.sleep(30_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
    }

    private void respond(String path, int status, String contentType, byte[] body) {
        server.createContext(path, exchange -> {
            received = new Received(exchange.getRequestMethod(), exchange.getRequestURI().toString(),
                    exchange.getRequestHeaders(),
                    new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.getResponseHeaders().set("Content-Type", contentType);
            exchange.sendResponseHeaders(status, body.length);
            try (var out = exchange.getResponseBody()) {
                out.write(body);
            }
        });
    }
}
