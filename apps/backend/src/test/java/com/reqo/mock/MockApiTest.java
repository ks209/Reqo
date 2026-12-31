package com.reqo.mock;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import com.reqo.support.ApiTest;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class MockApiTest extends ApiTest {

    private final HttpClient http = HttpClient.newHttpClient();
    private String projectId;
    private String mockId;
    private int port;

    private static final String DEFINITION = """
            {"routes":[
               {"id":"r1","method":"GET","path":"/users/:id/greeting","response":{"status":200,
                 "headers":[{"name":"X-Seen","value":"{{header.x-name}}"}],
                 "body":"{\\"hello\\":\\"{{path.id}}\\",\\"page\\":\\"{{query.page}}\\",\\"quote\\":\\"{{query.q}}\\"}","delayMs":0},
                "variants":[{"scenarioId":"down","response":{"status":503,"body":"down for {{method}}","delayMs":0}}]},
               {"id":"r2","method":"POST","path":"/echo","response":{"status":201,"body":"{\\"name\\":\\"{{body.user.name}}\\"}","delayMs":0}},
               {"id":"r3","method":"ANY","path":"/files/*","response":{"status":200,"body":"any file","delayMs":0}}],
             "resources":[{"id":"u","path":"/users","idField":"id","seed":"[{\\"id\\":1,\\"name\\":\\"Ann\\"},{\\"id\\":2,\\"name\\":\\"Bo\\"}]"}],
             "scenarios":[{"id":"down","name":"Server down"}],
             "cors":false}""";

    @BeforeEach
    void create() throws Exception {
        projectId = newProject();
        try (ServerSocket free = new ServerSocket(0)) {
            port = free.getLocalPort();
        }
        mockId = createdId("/api/projects/" + projectId + "/mocks", input("Shop API", port, DEFINITION));
    }

    @AfterEach
    void stop() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/stop");
    }

    private static String input(String name, int port, String definition) {
        return "{\"name\":\"%s\",\"port\":%d,\"definition\":%s}".formatted(name, port, definition);
    }

    private HttpResponse<String> send(String method, String path, String body, String... headers) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        if (headers.length > 0) {
            request.headers(headers);
        }
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void isStoppedUntilStarted() throws Exception {
        call(GET, "/api/projects/" + projectId + "/mocks")
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].name").value("Shop API"))
                .andExpect(jsonPath("$[0].running").value(false));
        call(GET, "/api/mocks/" + mockId)
                .andExpect(jsonPath("$.definition.routes", hasSize(3)))
                .andExpect(jsonPath("$.definition.resources[0].path").value("/users"));
        try {
            new Socket("127.0.0.1", port).close();
            throw new AssertionError("something listens before the mock started");
        } catch (ConnectException expected) {
            // as it should
        }
    }

    @Test
    void answersFromRoutesWithValuesOfTheRequest() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/start").andExpect(jsonPath("$.running").value(true));

        HttpResponse<String> greeting = send("GET", "/users/a%20b/greeting?page=2&q=%22hi%22", null, "X-Name", "Cy");
        assertThat(greeting.statusCode()).isEqualTo(200);
        assertThat(greeting.body()).isEqualTo("{\"hello\":\"a b\",\"page\":\"2\",\"quote\":\"\\\"hi\\\"\"}");
        assertThat(greeting.headers().firstValue("Content-Type")).hasValue("application/json");
        assertThat(greeting.headers().firstValue("X-Seen")).hasValue("Cy");
        assertThat(greeting.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();

        assertThat(send("POST", "/echo", "{\"user\":{\"name\":\"Di\"}}").body()).isEqualTo("{\"name\":\"Di\"}");
        assertThat(send("DELETE", "/files/a/b.txt", null).body()).isEqualTo("any file");
        HttpResponse<String> missing = send("GET", "/nothing", null);
        assertThat(missing.statusCode()).isEqualTo(404);
        assertThat(missing.body()).contains("No route of this mock matches GET /nothing");

        String activity = call(GET, "/api/mocks/" + mockId + "/activity").andReturn().getResponse().getContentAsString();
        assertThat(JsonPath.<List<String>>read(activity, "$.log[*].path"))
                .containsExactly("/users/a%20b/greeting?page=2&q=%22hi%22", "/echo", "/files/a/b.txt", "/nothing");
        assertThat(JsonPath.<String>read(activity, "$.log[0].matched")).isEqualTo("GET /users/:id/greeting");
        int second = JsonPath.read(activity, "$.log[1].id");
        call(GET, "/api/mocks/" + mockId + "/activity?after=" + second).andExpect(jsonPath("$.log", hasSize(2)));
        call(DELETE, "/api/mocks/" + mockId + "/log").andExpect(status().isNoContent());
        call(GET, "/api/mocks/" + mockId + "/activity").andExpect(jsonPath("$.log", hasSize(0)));
    }

    @Test
    void aWorkflowRunCanResetTheRunningMocksFirst() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/start");
        send("POST", "/users", "{\"name\":\"Cy\"}");
        String workflow = createdId("/api/projects/" + projectId + "/workflows", "{\"name\":\"Fresh\"}");
        call(PUT, "/api/workflows/" + workflow, """
                {"name":"Fresh","nodes":[{"id":"w","name":"","x":0,"y":0,"config":{"type":"DELAY","milliseconds":1}}],"edges":[]}""")
                .andExpect(status().isOk());

        call(POST, "/api/workflows/" + workflow + "/runs", "{}").andExpect(status().isCreated());
        assertThat(send("GET", "/users", null).body()).contains("Cy");
        call(POST, "/api/workflows/" + workflow + "/runs", "{\"resetMocks\":true}").andExpect(status().isCreated());
        assertThat(send("GET", "/users", null).body()).isEqualTo("[{\"id\":1,\"name\":\"Ann\"},{\"id\":2,\"name\":\"Bo\"}]");
    }

    @Test
    void keepsTheStateOfResourcesUntilReset() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/start");
        assertThat(send("GET", "/users", null).body()).isEqualTo("[{\"id\":1,\"name\":\"Ann\"},{\"id\":2,\"name\":\"Bo\"}]");
        HttpResponse<String> created = send("POST", "/users", "{\"name\":\"Cy\"}");
        assertThat(created.statusCode()).isEqualTo(201);
        assertThat(created.body()).isEqualTo("{\"name\":\"Cy\",\"id\":3}");
        assertThat(created.headers().firstValue("Location")).hasValue("/users/3");
        assertThat(send("POST", "/users", "{\"id\":3}").statusCode()).isEqualTo(409);
        assertThat(send("POST", "/users", "[1]").statusCode()).isEqualTo(400);

        assertThat(send("PATCH", "/users/1", "{\"name\":\"Anna\",\"id\":99}").body()).isEqualTo("{\"id\":1,\"name\":\"Anna\"}");
        assertThat(send("PUT", "/users/2", "{\"age\":4}").body()).isEqualTo("{\"age\":4,\"id\":2}");
        assertThat(send("PUT", "/users/x7", "{}").statusCode()).isEqualTo(201);
        assertThat(send("DELETE", "/users/3", null).statusCode()).isEqualTo(204);
        assertThat(send("GET", "/users/3", null).statusCode()).isEqualTo(404);
        assertThat(send("GET", "/users?name=Anna", null).body()).isEqualTo("[{\"id\":1,\"name\":\"Anna\"}]");
        assertThat(send("DELETE", "/users", null).statusCode()).isEqualTo(405);

        call(GET, "/api/mocks/" + mockId + "/activity").andExpect(jsonPath("$.items.u", hasSize(3)));
        String peeked = call(GET, "/api/mocks/" + mockId + "/peek?path=/users?name=Anna").andReturn().getResponse().getContentAsString();
        assertThat(JsonPath.<String>read(peeked, "$.body")).isEqualTo("[{\"id\":1,\"name\":\"Anna\"}]");
        call(GET, "/api/mocks/" + mockId + "/peek?path=nope").andExpect(status().isBadRequest());
        call(POST, "/api/mocks/" + mockId + "/reset").andExpect(status().isNoContent());
        assertThat(send("GET", "/users", null).body()).isEqualTo("[{\"id\":1,\"name\":\"Ann\"},{\"id\":2,\"name\":\"Bo\"}]");

        // Stopping forgets the items too.
        send("DELETE", "/users/1", null);
        call(POST, "/api/mocks/" + mockId + "/stop");
        call(POST, "/api/mocks/" + mockId + "/start");
        assertThat(send("GET", "/users/1", null).statusCode()).isEqualTo(200);
    }

    @Test
    void switchesScenariosAndTakesChangesWhileRunning() throws Exception {
        call(PUT, "/api/mocks/" + mockId + "/scenario", "{\"scenarioId\":\"down\"}").andExpect(jsonPath("$.scenarioId").value("down"));
        call(POST, "/api/mocks/" + mockId + "/start");
        HttpResponse<String> down = send("GET", "/users/1/greeting", null);
        assertThat(down.statusCode()).isEqualTo(503);
        assertThat(down.body()).isEqualTo("down for GET");
        call(PUT, "/api/mocks/" + mockId + "/scenario", "{\"scenarioId\":null}").andExpect(jsonPath("$.scenarioId").isEmpty());
        assertThat(send("GET", "/users/1/greeting", null).statusCode()).isEqualTo(200);
        call(PUT, "/api/mocks/" + mockId + "/scenario", "{\"scenarioId\":\"nope\"}").andExpect(status().isNotFound());

        String changed = DEFINITION.replace("\"cors\":false", "\"cors\":true").replace("\"body\":\"any file\"", "\"body\":\"new file\"");
        call(PUT, "/api/mocks/" + mockId, input("Shop API", port, changed)).andExpect(jsonPath("$.running").value(true));
        HttpResponse<String> file = send("GET", "/files/x", null);
        assertThat(file.body()).isEqualTo("new file");
        assertThat(file.headers().firstValue("Access-Control-Allow-Origin")).hasValue("*");
        HttpResponse<String> preflight = send("OPTIONS", "/users", null, "Origin", "http://example.test",
                "Access-Control-Request-Method", "POST");
        assertThat(preflight.statusCode()).isEqualTo(204);

        // A new port: it moves there.
        int previous = port;
        try (ServerSocket free = new ServerSocket(0)) {
            port = free.getLocalPort();
        }
        call(PUT, "/api/mocks/" + mockId, input("Shop API", port, changed)).andExpect(jsonPath("$.port").value(port));
        assertThat(send("GET", "/files/x", null).statusCode()).isEqualTo(200);
        try {
            new Socket("127.0.0.1", previous).close();
            throw new AssertionError("the old port still listens");
        } catch (ConnectException expected) {
            // as it should
        }
    }

    @Test
    void answersOnlyToLocalNames() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/start");
        try (Socket socket = new Socket("127.0.0.1", port)) {
            OutputStream out = socket.getOutputStream();
            out.write("GET /users HTTP/1.1\r\nHost: evil.example:%d\r\nConnection: close\r\n\r\n".formatted(port)
                    .getBytes(StandardCharsets.US_ASCII));
            out.flush();
            InputStream in = socket.getInputStream();
            assertThat(new String(in.readAllBytes(), StandardCharsets.UTF_8)).startsWith("HTTP/1.1 403");
        }
        assertThat(send("GET", "/users", null, "Origin", "http://example.test").headers()
                .firstValue("Access-Control-Allow-Origin")).isEmpty();
    }

    @Test
    void saysWhenThePortIsTaken() throws Exception {
        try (ServerSocket taken = new ServerSocket(port, 1, java.net.InetAddress.getLoopbackAddress())) {
            call(POST, "/api/mocks/" + mockId + "/start")
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PORT_IN_USE"));
        }
        call(GET, "/api/mocks/" + mockId).andExpect(jsonPath("$.running").value(false));
    }

    @Test
    void goesOnWithItsItemsWhenItCannotMoveAndTakesThemAlongWhenItCan() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/start");
        send("POST", "/users", "{\"name\":\"Cy\"}");
        try (ServerSocket taken = new ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress())) {
            call(PUT, "/api/mocks/" + mockId, input("Shop API", taken.getLocalPort(), DEFINITION))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PORT_IN_USE"));
        }
        call(GET, "/api/mocks/" + mockId).andExpect(jsonPath("$.running").value(true))
                .andExpect(jsonPath("$.port").value(port));
        assertThat(send("GET", "/users", null).body()).contains("Cy");

        try (ServerSocket free = new ServerSocket(0)) {
            port = free.getLocalPort();
        }
        call(PUT, "/api/mocks/" + mockId, input("Shop API", port, DEFINITION)).andExpect(status().isOk());
        assertThat(send("GET", "/users", null).body()).contains("Cy");
    }

    @Test
    void refusesDefinitionsThatCannotWork() throws Exception {
        String base = "/api/projects/" + projectId + "/mocks";
        for (String wrong : List.of(
                input("A", 80, "{}"),
                input("", 4010, "{}"),
                input("A", 4010, "{\"routes\":[{\"id\":\"a\",\"method\":\"GET\",\"path\":\"users\",\"response\":{\"status\":200}}]}"),
                input("A", 4010, "{\"routes\":[{\"id\":\"a\",\"method\":\"GET\",\"path\":\"/u\",\"response\":{\"status\":700}}]}"),
                input("A", 4010, "{\"routes\":[{\"id\":\"a\",\"method\":\"GET\",\"path\":\"/u\",\"response\":{\"status\":200},"
                        + "\"variants\":[{\"scenarioId\":\"none\",\"response\":{\"status\":200}}]}]}"),
                input("A", 4010, "{\"resources\":[{\"id\":\"a\",\"path\":\"/u\",\"idField\":\"id\",\"seed\":\"{}\"}]}"),
                input("A", 4010, "{\"resources\":[{\"id\":\"a\",\"path\":\"/u/:id\",\"idField\":\"id\",\"seed\":\"[]\"}]}"),
                input("A", 4010, "{\"routes\":[{\"id\":\"a\",\"method\":\"GET\",\"path\":\"/u\",\"response\":{\"status\":200}}],"
                        + "\"scenarios\":[{\"id\":\"a\",\"name\":\"Same id\"}]}"),
                input("A", 4010, "{\"routes\":[{\"id\":\"a\",\"method\":\"GET\",\"path\":\"/u\",\"response\":{\"status\":200,"
                        + "\"headers\":[{\"name\":\"X\",\"value\":\"a\\r\\nb\"}]}}]}"))) {
            call(POST, base, wrong).andExpect(status().isBadRequest());
        }
        call(GET, base).andExpect(jsonPath("$", hasSize(1)));
    }

    @Test
    void peeksWhileStoppedFromTheSeeds() throws Exception {
        call(GET, "/api/mocks/" + mockId + "/peek?path=/users/2")
                .andExpect(jsonPath("$.status").value(200))
                .andExpect(jsonPath("$.body").value("{\"id\":2,\"name\":\"Bo\"}"))
                .andExpect(jsonPath("$.matched").value("Resource /users"));
        call(GET, "/api/mocks/" + mockId + "/activity").andExpect(jsonPath("$.log", hasSize(0)));
    }

    @Test
    void deletingStopsIt() throws Exception {
        call(POST, "/api/mocks/" + mockId + "/start");
        call(DELETE, "/api/mocks/" + mockId).andExpect(status().isNoContent());
        call(GET, "/api/mocks/" + mockId).andExpect(status().isNotFound());
        try {
            send("GET", "/users", null);
            throw new AssertionError("still answers");
        } catch (IOException expected) {
            // as it should
        }
    }
}
