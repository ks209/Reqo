package com.reqo.execution;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Runs the workflows of a project folder from the command line, as CI does. */
class HeadlessRunTest {

    @TempDir
    Path folder;

    private HttpServer server;
    private final ByteArrayOutputStream out = new ByteArrayOutputStream();
    private final ByteArrayOutputStream err = new ByteArrayOutputStream();

    @BeforeEach
    void setUp() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/me", exchange -> {
            boolean signedIn = "Bearer s3cret".equals(exchange.getRequestHeaders().getFirst("Authorization"));
            byte[] body = (signedIn ? "{\"name\":\"Asha\"}" : "{}").getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(signedIn ? 200 : 401, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        write("reqo.json", """
                {"format":"reqo-project","version":1,"name":"Shop"}
                """);
        write("collections/shop/collection.json", """
                {"name":"Shop"}
                """);
        write("collections/shop/me.json", """
                {"id":"req-me","name":"Me","definition":{"method":"GET","url":"{{baseUrl}}/me",
                 "auth":{"type":"BEARER","token":"{{token}}"},
                 "checks":[{"source":"STATUS","path":"","operator":"EQUALS","expected":"200"}]}}
                """);
        write("environments/ci.json", """
                {"name":"CI","variables":[{"name":"baseUrl","value":"%s","secret":false},
                 {"name":"token","value":"","secret":true}]}
                """.formatted(base));
        write("workflows/who-am-i.json", """
                {"name":"Who am I","nodes":[{"id":"a","name":"Me","x":0,"y":0,
                 "config":{"type":"HTTP_REQUEST","requestId":"req-me"}}],"edges":[]}
                """);
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    @Test
    void passesWithTheSecretFromTheEnvironmentAndWritesAJunitReport() throws Exception {
        Path junit = folder.resolve("reports/reqo.xml");
        int code = run(Map.of("REQO_VAR_token", "s3cret"), folder.toString(), "--env", "ci", "--junit",
                junit.toString());

        assertThat(code).as(err.toString()).isZero();
        assertThat(out.toString()).contains("PASS Who am I").contains("All 1 passed.");
        assertThat(Files.readString(junit)).contains("<testsuites name=\"Reqo\" tests=\"1\" failures=\"0\"")
                .contains("<testcase name=\"Me\"").doesNotContain("s3cret");
    }

    @Test
    void failsWhenAStepFails() throws Exception {
        int code = run(Map.of(), folder.toString(), "--env", "CI", "--var", "token=wrong");

        assertThat(code).isEqualTo(1);
        assertThat(out.toString()).contains("FAIL Who am I").contains("1 of 1 did not pass.");
    }

    @Test
    void explainsWhatIsWrongWithTheCommand() throws Exception {
        assertThat(run(Map.of())).isEqualTo(2);
        assertThat(err.toString()).contains("Name the project folder to run.").contains("Usage:");

        err.reset();
        assertThat(run(Map.of(), folder.toString(), "--env", "Staging")).isEqualTo(2);
        assertThat(err.toString()).contains("The project has no environment named Staging. It has: CI.");

        err.reset();
        assertThat(run(Map.of(), folder.resolve("collections").toString())).isEqualTo(2);
        assertThat(err.toString()).contains("It has no reqo.json file.");
    }

    private int run(Map<String, String> env, String... args) {
        return HeadlessRun.run(args, env, new PrintStream(out, true, StandardCharsets.UTF_8),
                new PrintStream(err, true, StandardCharsets.UTF_8));
    }

    private void write(String path, String content) throws Exception {
        Path file = folder.resolve(path);
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
    }
}
