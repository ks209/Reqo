package com.reqo.request.send;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;

import com.reqo.support.ApiTest;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.web.servlet.ResultActions;

/** GraphQL and file bodies, and OAuth 2.0 tokens, against a local server. */
class BodiesAndOAuthApiTest extends ApiTest {

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final List<String> tokenForms = new CopyOnWriteArrayList<>();
    private final List<String> tokenAuthorizations = new CopyOnWriteArrayList<>();
    private final AtomicInteger issued = new AtomicInteger();
    private volatile String expiresIn = "3600";
    private volatile String lastBody;
    private volatile String lastContentType;
    private volatile String lastAuthorization;
    private volatile String refusedToken;
    private HttpServer server;
    private String base;

    @BeforeEach
    void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(executor);
        base = "http://127.0.0.1:" + server.getAddress().getPort();
        server.createContext("/echo", exchange -> {
            lastBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.ISO_8859_1);
            lastContentType = exchange.getRequestHeaders().getFirst("Content-Type");
            lastAuthorization = exchange.getRequestHeaders().getFirst("Authorization");
            boolean refused = lastAuthorization != null && lastAuthorization.equals("Bearer " + refusedToken);
            exchange.sendResponseHeaders(refused ? 401 : 200, -1);
            exchange.close();
        });
        server.createContext("/token", exchange -> {
            String form = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            tokenForms.add(form);
            tokenAuthorizations.add(String.valueOf(exchange.getRequestHeaders().getFirst("Authorization")));
            byte[] answer;
            int status = 200;
            if (form.contains("client_secret=wrong") || form.contains("refresh_token=revoked")) {
                status = 400;
                answer = "{\"error\":\"invalid_client\",\"error_description\":\"Unknown client.\"}".getBytes();
            } else {
                int number = issued.incrementAndGet();
                answer = ("{\"access_token\":\"at" + number + "\",\"token_type\":\"Bearer\",\"expires_in\":" + expiresIn
                        + ",\"refresh_token\":\"rt" + number + "\"}").getBytes(StandardCharsets.UTF_8);
            }
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, answer.length);
            try (var out = exchange.getResponseBody()) {
                out.write(answer);
            }
        });
        server.start();
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
        executor.shutdownNow();
    }

    @Test
    void sendsAGraphQlQueryWithItsVariablesAsJson() throws Exception {
        send("""
                {"method":"POST","url":"%s/echo","body":{"type":"GRAPHQL","text":"query($id: ID!) { order(id: $id) { id } }",
                 "variables":"{\\"id\\": 7}"}}""".formatted(base))
                .andExpect(jsonPath("$.response.status").value(200));
        assertThat(lastContentType).isEqualTo("application/json");
        assertThat(lastBody).isEqualTo("{\"query\":\"query($id: ID!) { order(id: $id) { id } }\",\"variables\":{\"id\":7}}");

        send("""
                {"method":"POST","url":"%s/echo","body":{"type":"GRAPHQL","text":"{ a }","variables":"[1]"}}""".formatted(base))
                .andExpect(jsonPath("$.error.code").value("INVALID_BODY"));
    }

    @Test
    void uploadsAFileInAMultipartForm(@TempDir Path folder) throws Exception {
        Path file = folder.resolve("photo.png");
        Files.write(file, new byte[] {(byte) 0x89, 'P', 'N', 'G', 0, (byte) 0xff});
        String path = file.toString().replace("\\", "\\\\");

        send("""
                {"method":"POST","url":"%s/echo","body":{"type":"MULTIPART","fields":[
                  {"name":"title","value":"Holiday","enabled":true},
                  {"name":"photo","value":"%s","enabled":true,"file":true}]}}""".formatted(base, path))
                .andExpect(jsonPath("$.response.status").value(200));
        assertThat(lastContentType).startsWith("multipart/form-data; boundary=");
        assertThat(lastBody).contains("name=\"title\"\r\n\r\nHoliday\r\n")
                .contains("name=\"photo\"; filename=\"photo.png\"\r\nContent-Type: ")
                .contains(new String(new byte[] {(byte) 0x89, 'P', 'N', 'G', 0, (byte) 0xff}, StandardCharsets.ISO_8859_1));

        Files.delete(file);
        send("""
                {"method":"POST","url":"%s/echo","body":{"type":"MULTIPART","fields":[
                  {"name":"photo","value":"%s","enabled":true,"file":true}]}}""".formatted(base, path))
                .andExpect(jsonPath("$.error.code").value("FILE_NOT_FOUND"));
    }

    @Test
    void getsAnOAuthTokenOnceAndSendsItAsABearerToken() throws Exception {
        String request = oauth("CLIENT_CREDENTIALS", "s3cret", "HEADER", "read write");
        send(request).andExpect(jsonPath("$.response.status").value(200));
        send(request).andExpect(jsonPath("$.response.status").value(200));

        assertThat(lastAuthorization).isEqualTo("Bearer at1");
        assertThat(tokenForms).containsExactly("grant_type=client_credentials&scope=read%20write");
        assertThat(tokenAuthorizations.getFirst()).isEqualTo("Basic Y2xpZW50OnMzY3JldA==");

        // Other settings are another token.
        send(oauth("PASSWORD", "s3cret", "BODY", "")).andExpect(jsonPath("$.response.status").value(200));
        assertThat(lastAuthorization).isEqualTo("Bearer at2");
        assertThat(tokenForms.getLast())
                .isEqualTo("grant_type=password&username=ann&password=pw&client_id=client&client_secret=s3cret");
    }

    @Test
    void renewsAnExpiredTokenWithTheRefreshTokenAndARefusedOneOnce() throws Exception {
        expiresIn = "10"; // within the 30 seconds of renewing early, so expired at once
        String request = oauth("CLIENT_CREDENTIALS", "renew", "HEADER", "");
        send(request);
        send(request);
        assertThat(tokenForms.getLast()).isEqualTo("grant_type=refresh_token&refresh_token=rt1");
        assertThat(lastAuthorization).isEqualTo("Bearer at2");

        expiresIn = "3600";
        send(request); // renewed once more, now for an hour
        refusedToken = "at3";
        send(request).andExpect(jsonPath("$.response.status").value(200));
        assertThat(lastAuthorization).isEqualTo("Bearer at4");
    }

    @Test
    void explainsWhatTheTokenEndpointSaid() throws Exception {
        send(oauth("CLIENT_CREDENTIALS", "wrong", "BODY", ""))
                .andExpect(jsonPath("$.response").isEmpty())
                .andExpect(jsonPath("$.error.code").value("OAUTH_FAILED"))
                .andExpect(jsonPath("$.error.message").value("The token endpoint answered 400: Unknown client."));
        send("""
                {"method":"GET","url":"%s/echo","auth":{"type":"OAUTH2","oauth2":{"tokenUrl":"ftp://x"}}}""".formatted(base))
                .andExpect(jsonPath("$.error.message", containsString("starting with http")));
    }

    private String oauth(String grant, String secret, String clientIn, String scope) {
        return """
                {"method":"GET","url":"%s/echo","auth":{"type":"OAUTH2","username":"ann","password":"pw","oauth2":{
                 "grant":"%s","tokenUrl":"%s/token","clientId":"client","clientSecret":"%s","scope":"%s","clientIn":"%s"}}}"""
                .formatted(base, grant, base, secret, scope, clientIn);
    }

    private ResultActions send(String definition) throws Exception {
        return call(POST, "/api/requests/send", "{\"environmentId\":null,\"definition\":" + definition + "}");
    }
}
