package com.reqo.execution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import com.reqo.support.ApiTest;
import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;

/** Runs workflows against a local server. */
class RunApiTest extends ApiTest {

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final CountDownLatch reached = new CountDownLatch(1);
    private volatile String kept;
    private HttpServer server;
    private String project;
    private String collection;
    private String workflow;

    @BeforeEach
    void setUp() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(executor);
        server.createContext("/login", exchange -> respond(exchange, 200,
                "{\"token\":\"abc\",\"user\":{\"id\":12345678901234567890,\"roles\":[\"admin\"]}}"));
        server.createContext("/me", exchange -> {
            boolean signedIn = "Bearer abc".equals(exchange.getRequestHeaders().getFirst("Authorization"));
            respond(exchange, signedIn ? 200 : 401, signedIn ? "{\"name\":\"Asha\"}" : "{}");
        });
        server.createContext("/large", exchange -> respond(exchange, 200,
                "{\"filler\":\"" + "x".repeat(300_000) + "\",\"last\":\"found\"}"));
        server.createContext("/tricky", exchange -> respond(exchange, 200, "{\"note\":\"{{password}}\"}"));
        server.createContext("/keep", exchange -> {
            kept = exchange.getRequestURI().getQuery();
            respond(exchange, 200, "{}");
        });
        server.createContext("/never", exchange -> {
            reached.countDown();
            try {
                Thread.sleep(60_000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        project = newProject();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        createdId("/api/projects/" + project + "/environments",
                "{\"name\":\"Local\",\"variables\":[{\"name\":\"baseUrl\",\"value\":\"" + base + "\",\"secret\":false}]}");
        collection = createdId("/api/projects/" + project + "/collections", "{\"name\":\"Shop\"}");
        workflow = createdId("/api/projects/" + project + "/workflows", "{\"name\":\"Sign in\"}");
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
        executor.shutdownNow();
    }

    private static void respond(com.sun.net.httpserver.HttpExchange exchange, int status, String text)
            throws java.io.IOException {
        byte[] body = text.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
    }

    private String request(String name, String definition) throws Exception {
        return createdId("/api/collections/" + collection + "/requests",
                "{\"name\":\"" + name + "\",\"definition\":" + definition + "}");
    }

    private static String node(String id, int y, String config) {
        return "{\"id\":\"%s\",\"name\":\"\",\"x\":0,\"y\":%d,\"config\":%s}".formatted(id, y, config);
    }

    private static String edge(String source, String target) {
        return "{\"source\":\"%s\",\"target\":\"%s\"}".formatted(source, target);
    }

    private static String branch(String source, String target, String branch) {
        return "{\"source\":\"%s\",\"target\":\"%s\",\"branch\":\"%s\"}".formatted(source, target, branch);
    }

    private void save(String nodes, String edges) throws Exception {
        call(PUT, "/api/workflows/" + workflow,
                "{\"name\":\"Sign in\",\"nodes\":[" + nodes + "],\"edges\":[" + edges + "]}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.problems", hasSize(0)));
    }

    private String environment() throws Exception {
        String list = call(GET, "/api/projects/" + project + "/environments").andReturn().getResponse()
                .getContentAsString();
        return JsonPath.read(list, "$[0].id");
    }

    private String start(String environmentId) throws Exception {
        String body = call(POST, "/api/workflows/" + workflow + "/runs",
                environmentId == null ? "{}" : "{\"environmentId\":\"" + environmentId + "\"}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("RUNNING"))
                .andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.id");
    }

    /** Waits for the run to end, then gives it. */
    private ResultActions finished(String run) throws Exception {
        long until = System.currentTimeMillis() + 15_000;
        while (System.currentTimeMillis() < until) {
            String body = call(GET, "/api/runs/" + run).andReturn().getResponse().getContentAsString();
            if (!"RUNNING".equals(JsonPath.read(body, "$.status"))) {
                return call(GET, "/api/runs/" + run);
            }
            Thread.sleep(50);
        }
        throw new AssertionError("The run did not end.");
    }

    @Test
    void runsTheStepsInOrderWithTheVariablesTheySet() throws Exception {
        String login = request("Login", "{\"method\":\"POST\",\"url\":\"{{baseUrl}}/login\"}");
        String me = request("Me", """
                {"method":"GET","url":"{{baseUrl}}/me","headers":[{"name":"Authorization","value":"Bearer {{token}}","enabled":true}]}""");
        save(String.join(",",
                node("login", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + login + "\"}"),
                node("token", 100, """
                        {"type":"EXTRACT_VARIABLE","variables":[
                          {"name":"token","source":"BODY","path":"$.token"},
                          {"name":"userId","source":"BODY","path":"$.user.id"},
                          {"name":"user","source":"BODY","path":"$.user"}]}"""),
                node("checks", 200, """
                        {"type":"ASSERTION","checks":[
                          {"source":"STATUS","operator":"EQUALS","expected":"200"},
                          {"source":"BODY","path":"$.user.id","operator":"EQUALS","expected":"12345678901234567890"},
                          {"source":"HEADER","path":"content-type","operator":"CONTAINS","expected":"json"},
                          {"source":"TIME","operator":"LESS_THAN","expected":"10000"}]}"""),
                node("me", 300, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + me + "\"}"),
                node("if", 400, "{\"type\":\"CONDITION\",\"left\":\"{{token}}\",\"operator\":\"EQUALS\",\"right\":\"abc\"}"),
                node("yes", 500, "{\"type\":\"TRANSFORM\",\"variables\":[{\"name\":\"greeting\",\"value\":\"Hi {{token}}\"}]}"),
                node("no", 500, "{\"type\":\"MOCK_REQUEST\",\"status\":500,\"body\":\"{}\",\"milliseconds\":0}"),
                node("after", 600, "{\"type\":\"DELAY\",\"milliseconds\":1}")),
                String.join(",", edge("login", "token"), edge("token", "checks"), edge("checks", "me"),
                        edge("me", "if"), branch("if", "yes", "TRUE"), branch("if", "no", "FALSE"),
                        edge("yes", "after"), edge("no", "after")));

        String run = start(environment());

        finished(run).andExpect(jsonPath("$.status").value("PASSED"))
                .andExpect(jsonPath("$.message").isEmpty())
                .andExpect(jsonPath("$.workflowName").value("Sign in"))
                .andExpect(jsonPath("$.finishedAt").isNotEmpty())
                .andExpect(jsonPath("$.steps[*].nodeId",
                        contains("login", "token", "checks", "me", "if", "yes", "no", "after")))
                .andExpect(jsonPath("$.steps[*].status",
                        contains("PASSED", "PASSED", "PASSED", "PASSED", "PASSED", "PASSED", "SKIPPED", "PASSED")))
                .andExpect(jsonPath("$.steps[0].name").value("Login"))
                .andExpect(jsonPath("$.steps[0].request.method").value("POST"))
                .andExpect(jsonPath("$.steps[0].request.url").value(org.hamcrest.Matchers.endsWith("/login")))
                .andExpect(jsonPath("$.steps[0].response.status").value(200))
                .andExpect(jsonPath("$.steps[0].message").value(org.hamcrest.Matchers.startsWith("200 OK · ")))
                .andExpect(jsonPath("$.steps[1].variables.token").value("abc"))
                .andExpect(jsonPath("$.steps[1].variables.userId").value("12345678901234567890"))
                .andExpect(jsonPath("$.steps[1].variables.user").value("{\"id\":12345678901234567890,\"roles\":[\"admin\"]}"))
                .andExpect(jsonPath("$.steps[2].checks", hasSize(4)))
                .andExpect(jsonPath("$.steps[2].checks[1].description").value("$.user.id equals 12345678901234567890"))
                .andExpect(jsonPath("$.steps[3].response.status").value(200))
                .andExpect(jsonPath("$.steps[4].branch").value("TRUE"))
                .andExpect(jsonPath("$.steps[6].message").value("Skipped: the condition went the other way."))
                .andExpect(jsonPath("$.variables.greeting").value("Hi abc"));

        call(GET, "/api/projects/" + project + "/runs").andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].status").value("PASSED"))
                .andExpect(jsonPath("$[0].stepsTotal").value(8))
                .andExpect(jsonPath("$[0].stepsPassed").value(7))
                .andExpect(jsonPath("$[0].stepsFailed").value(0));
    }

    @Test
    void stopsAtTheFirstStepThatFails() throws Exception {
        String me = request("Me", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/me\"}");
        save(String.join(",",
                node("me", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + me + "\"}"),
                node("check", 100, """
                        {"type":"ASSERTION","checks":[
                          {"source":"STATUS","operator":"EQUALS","expected":"200"},
                          {"source":"BODY","path":"$.name","operator":"EXISTS"}]}"""),
                node("after", 200, "{\"type\":\"DELAY\",\"milliseconds\":1}")),
                String.join(",", edge("me", "check"), edge("check", "after")));

        finished(start(environment())).andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.message").value("“Assertion” failed: 2 checks failed."))
                .andExpect(jsonPath("$.steps", hasSize(2)))
                .andExpect(jsonPath("$.steps[1].status").value("FAILED"))
                .andExpect(jsonPath("$.steps[1].checks[0].passed").value(false))
                .andExpect(jsonPath("$.steps[1].checks[0].actual").value("401"))
                .andExpect(jsonPath("$.steps[1].checks[1].actual").isEmpty());
    }

    @Test
    void keepsGoingAfterAFailureWhenAsked() throws Exception {
        String me = request("Me", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/me\"}");
        save(String.join(",",
                node("me", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + me + "\"}"),
                node("check", 100, "{\"type\":\"ASSERTION\",\"checks\":[{\"source\":\"STATUS\",\"operator\":\"EQUALS\",\"expected\":\"200\"}]}"),
                node("after", 200, "{\"type\":\"DELAY\",\"milliseconds\":1}"),
                node("other", 300, "{\"type\":\"MOCK_REQUEST\",\"status\":500,\"body\":\"\",\"milliseconds\":0}"),
                node("otherCheck", 400, "{\"type\":\"ASSERTION\",\"from\":\"other\",\"checks\":[{\"source\":\"STATUS\",\"operator\":\"LESS_THAN\",\"expected\":\"500\"}]}"),
                node("alone", 500, "{\"type\":\"DELAY\",\"milliseconds\":1}")),
                String.join(",", edge("me", "check"), edge("check", "after"), edge("other", "otherCheck")));

        String run = JsonPath.read(call(POST, "/api/workflows/" + workflow + "/runs",
                "{\"environmentId\":\"" + environment() + "\",\"keepGoing\":true}")
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString(), "$.id");
        finished(run).andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.message").value("2 steps failed. The first: “Assertion” failed: 1 check failed."))
                .andExpect(jsonPath("$.steps", hasSize(6)))
                .andExpect(jsonPath("$.steps[2].status").value("SKIPPED"))
                .andExpect(jsonPath("$.steps[2].message").value("Skipped: a step before it failed."))
                .andExpect(jsonPath("$.steps[4].status").value("FAILED"))
                .andExpect(jsonPath("$.steps[5].status").value("PASSED"));
    }

    @Test
    void makesUpValuesThatRepeatWithASeed() throws Exception {
        save(node("make", 0, """
                {"type":"TRANSFORM","variables":[{"name":"email","value":"{{$randomEmail}}"},
                 {"name":"id","value":"{{$uuid}} {{$randomInt}}"}]}"""), "");
        String first = startWith("{\"seed\":7}");
        String second = startWith("{\"seed\":7}");
        String unseeded = startWith("{}");
        String email = JsonPath.read(finished(first).andReturn().getResponse().getContentAsString(), "$.variables.email");
        assertThat(email).matches("[a-z]+\\.[a-z]+[0-9]+@example\\.com");
        finished(second).andExpect(jsonPath("$.variables.email").value(email));
        String other = JsonPath.read(finished(unseeded).andReturn().getResponse().getContentAsString(), "$.variables.id");
        assertThat(other).matches("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12} [0-9]+");
    }

    @Test
    void runsOnceForEveryRowOfDataAndReportsEachIteration() throws Exception {
        String me = request("Me", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/me\",\"headers\":[{\"name\":\"Authorization\",\"value\":\"Bearer {{token}}\",\"enabled\":true}]}");
        save(String.join(",",
                node("me", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + me + "\"}"),
                node("check", 100, "{\"type\":\"ASSERTION\",\"checks\":[{\"source\":\"STATUS\",\"operator\":\"EQUALS\",\"expected\":\"{{expected}}\"}]}")),
                edge("me", "check"));
        String data = "token,expected\nabc,200\nnope,200\n\"x,y\",401\n";
        String run = startWith("{\"environmentId\":\"" + environment() + "\",\"data\":" + quoted(data) + "}");
        String body = finished(run).andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.message").value("1 of 3 iterations failed. The first, 2: “Assertion” failed: 1 check failed."))
                .andExpect(jsonPath("$.iterations", hasSize(3)))
                .andExpect(jsonPath("$.iterations[0].status").value("PASSED"))
                .andExpect(jsonPath("$.iterations[1].data.token").value("nope"))
                .andExpect(jsonPath("$.iterations[2].data.token").value("x,y"))
                .andExpect(jsonPath("$.iterations[2].status").value("PASSED"))
                // A passed iteration that is not the last keeps no bodies; the failed one shown does.
                .andExpect(jsonPath("$.iterations[0].steps[0].response.body").isEmpty())
                .andExpect(jsonPath("$.steps[0].response.status").value(401))
                .andExpect(jsonPath("$.steps[0].response.body").value("{}"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("RUNNING");

        String junit = JsonPath.read(call(GET, "/api/runs/" + run + "/report?format=JUNIT").andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(), "$.content");
        assertThat(junit).startsWith("<?xml").contains("<testsuites name=\"Sign in\" tests=\"6\" failures=\"1\"")
                .contains("<testsuite name=\"Sign in #2 (token=nope, expected=200)\"")
                .contains("<failure message=\"1 check failed.\">").contains("FAILED: Status equals 200 (found 401)");
        String html = JsonPath.read(call(GET, "/api/runs/" + run + "/report?format=HTML")
                .andExpect(jsonPath("$.name", org.hamcrest.Matchers.endsWith(".html")))
                .andReturn().getResponse().getContentAsString(), "$.content");
        assertThat(html).startsWith("<!DOCTYPE html>").contains("3 iterations, 1 failed.").contains("#3 (token=x,y, expected=401)")
                .doesNotContain("<script");
    }

    @Test
    void repeatsARunAndRefusesDataItCannotRead() throws Exception {
        save(node("make", 0, "{\"type\":\"TRANSFORM\",\"variables\":[{\"name\":\"n\",\"value\":\"{{$randomInt}}\"}]}"), "");
        finished(startWith("{\"iterations\":4}")).andExpect(jsonPath("$.status").value("PASSED"))
                .andExpect(jsonPath("$.iterations", hasSize(4)))
                .andExpect(jsonPath("$.iterations[3].number").value(4));
        call(POST, "/api/workflows/" + workflow + "/runs", "{\"data\":\"a,b\\n1\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Line 2 of the CSV data has 1 values, not 2."));
        call(POST, "/api/workflows/" + workflow + "/runs", "{\"data\":\"[1]\"}").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_DATA"));
        call(POST, "/api/workflows/" + workflow + "/runs", "{\"iterations\":0}").andExpect(status().isBadRequest());
        finished(startWith("{\"data\":\"[{\\\"n\\\": 5, \\\"o\\\": {\\\"a\\\": 1}}]\"}"))
                .andExpect(jsonPath("$.iterations[0].data.n").value("5"))
                .andExpect(jsonPath("$.iterations[0].data.o").value("{\"a\":1}"));
    }

    private static String quoted(String text) {
        return "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\"";
    }

    private String startWith(String input) throws Exception {
        return JsonPath.read(call(POST, "/api/workflows/" + workflow + "/runs", input).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString(), "$.id");
    }

    @Test
    void failsWhenARequestCannotBeSent() throws Exception {
        String me = request("Me", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/me\"}");
        save(node("me", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + me + "\"}"), "");

        // Without the environment, {{baseUrl}} is unknown.
        finished(start(null)).andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.steps[0].status").value("FAILED"))
                .andExpect(jsonPath("$.steps[0].message").value(org.hamcrest.Matchers.containsString("baseUrl")));
    }

    @Test
    void failsAStepWhenTheChecksOfItsRequestFail() throws Exception {
        String me = request("Me", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/me\",\"checks\":["
                + "{\"source\":\"STATUS\",\"operator\":\"EQUALS\",\"expected\":\"200\"}]}");
        save(node("me", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + me + "\"}"), "");

        // Not signed in, so the status is 401.
        finished(start(environment())).andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.steps[0].message").value("1 check of the request failed."))
                .andExpect(jsonPath("$.steps[0].checks[0].actual").value("401"))
                .andExpect(jsonPath("$.steps[0].response.status").value(401));
    }

    @Test
    void refusesAWorkflowThatCannotRun() throws Exception {
        call(POST, "/api/workflows/" + workflow + "/runs", "{}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WORKFLOW_EMPTY"));
        call(PUT, "/api/workflows/" + workflow,
                "{\"name\":\"Sign in\",\"nodes\":[" + node("a", 0, "{\"type\":\"HTTP_REQUEST\"}") + "],\"edges\":[]}");
        call(POST, "/api/workflows/" + workflow + "/runs", "{}").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WORKFLOW_NOT_READY"))
                .andExpect(jsonPath("$.detail").value("Fix the problem in the workflow first."));
    }

    @Test
    void stopsARequestThatIsBeingSentAtOnce() throws Exception {
        String slow = request("Slow", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/never\",\"options\":{\"timeoutSeconds\":50}}");
        save(node("slow", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + slow + "\"}"), "");
        String run = start(environment());
        assertThat(reached.await(10, TimeUnit.SECONDS)).isTrue();

        long asked = System.nanoTime();
        call(POST, "/api/runs/" + run + "/cancel").andExpect(status().isNoContent());
        finished(run).andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.steps[0].status").value("FAILED"));
        assertThat(TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - asked)).isLessThan(5);
    }

    @Test
    void readsTheWholeOfALargeResponse() throws Exception {
        String large = request("Large", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/large\"}");
        save(node("get", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + large + "\"}") + ","
                + node("take", 100, "{\"type\":\"EXTRACT_VARIABLE\",\"from\":\"\",\"variables\":[{\"name\":\"last\","
                        + "\"source\":\"BODY\",\"path\":\"$.last\"}]}"), edge("get", "take"));

        finished(start(environment())).andExpect(jsonPath("$.status").value("PASSED"))
                .andExpect(jsonPath("$.variables.last").value("found"))
                .andExpect(jsonPath("$.steps[0].response.truncated").value(true));
    }

    @Test
    void neverReplacesVariablesNamedInAResponseAndKeepsSecretsOutOfTheAddress() throws Exception {
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        String environment = createdId("/api/projects/" + project + "/environments",
                "{\"name\":\"Secret\",\"variables\":[{\"name\":\"baseUrl\",\"value\":\"" + base + "\",\"secret\":false},"
                        + "{\"name\":\"password\",\"value\":\"hunter2\",\"secret\":true}]}");
        String tricky = request("Tricky", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/tricky\"}");
        String keep = request("Keep", "{\"method\":\"GET\",\"url\":\"{{baseUrl}}/keep\",\"params\":["
                + "{\"name\":\"note\",\"value\":\"{{note}}\",\"enabled\":true},{\"name\":\"p\",\"value\":\"{{password}}\",\"enabled\":true}]}");
        save(node("get", 0, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + tricky + "\"}") + ","
                + node("take", 100, "{\"type\":\"EXTRACT_VARIABLE\",\"from\":\"\",\"variables\":[{\"name\":\"note\","
                        + "\"source\":\"BODY\",\"path\":\"$.note\"}]}") + ","
                + node("send", 200, "{\"type\":\"HTTP_REQUEST\",\"requestId\":\"" + keep + "\"}"),
                edge("get", "take") + "," + edge("take", "send"));

        finished(start(environment)).andExpect(jsonPath("$.status").value("PASSED"))
                .andExpect(jsonPath("$.steps[2].request.url").value(base + "/keep?note=%7B%7Bpassword%7D%7D&p=***"));
        assertThat(kept).isEqualTo("note={{password}}&p=hunter2");
    }

    @Test
    void stopsARunOnRequestAndKeepsOnlyRunsThatEnded() throws Exception {
        save(node("wait", 0, "{\"type\":\"DELAY\",\"milliseconds\":600000}"), "");
        String run = start(null);

        call(GET, "/api/runs/" + run).andExpect(jsonPath("$.status").value("RUNNING"));
        call(DELETE, "/api/runs/" + run).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RUN_GOING_ON"));
        call(POST, "/api/runs/" + run + "/cancel").andExpect(status().isNoContent());

        finished(run).andExpect(jsonPath("$.status").value("CANCELLED"))
                .andExpect(jsonPath("$.message").value("Stopped during “Delay”."))
                .andExpect(jsonPath("$.steps[0].status").value("FAILED"));

        call(DELETE, "/api/projects/" + project + "/runs").andExpect(status().isNoContent());
        call(GET, "/api/projects/" + project + "/runs").andExpect(jsonPath("$", hasSize(0)));
        call(GET, "/api/runs/" + run).andExpect(status().isNotFound());
    }
}
