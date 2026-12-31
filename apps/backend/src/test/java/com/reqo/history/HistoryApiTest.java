package com.reqo.history;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import com.reqo.support.ApiTest;
import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.beans.factory.annotation.Autowired;

class HistoryApiTest extends ApiTest {

    private HttpServer server;
    private String base;

    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void startServer() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/orders", exchange -> {
            byte[] body = "{\"orders\":[1,2]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
        call(DELETE, "/api/history").andExpect(status().isNoContent());
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    @Test
    void keepsEachSentRequestWithItsResponseNewestFirst() throws Exception {
        String project = newProject();
        send("""
                {"projectId":"%s","name":"List orders","definition":{"method":"GET","url":"%s/orders",
                 "auth":{"type":"BEARER","token":"very-secret"}}}""".formatted(project, base));
        send("{\"definition\":{\"method\":\"POST\",\"url\":\"http://127.0.0.1:1/nothing\"}}");

        String list = call(GET, "/api/history").andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].method").value("POST"))
                .andExpect(jsonPath("$[0].status").isEmpty())
                .andExpect(jsonPath("$[0].errorCode").isNotEmpty())
                .andExpect(jsonPath("$[1].name").value("List orders"))
                .andExpect(jsonPath("$[1].projectId").value(project))
                .andExpect(jsonPath("$[1].url").value(base + "/orders"))
                .andExpect(jsonPath("$[1].status").value(200))
                .andExpect(jsonPath("$[1].sizeBytes").value(16))
                .andExpect(content().string(not(containsString("orders\\\":"))))
                .andReturn().getResponse().getContentAsString();
        String id = JsonPath.read(list, "$[1].id");

        call(GET, "/api/history/" + id).andExpect(status().isOk())
                .andExpect(jsonPath("$.definition.auth.token").value("very-secret"))
                .andExpect(jsonPath("$.result.response.body").value("{\"orders\":[1,2]}"))
                .andExpect(jsonPath("$.result.response.contentType").value("application/json"))
                .andExpect(jsonPath("$.sentAt").isNotEmpty());
        // Credentials are stored encrypted, as in saved requests.
        List<String> stored = jdbc.queryForList("select definition from request_history", String.class);
        org.assertj.core.api.Assertions.assertThat(String.join("", stored)).doesNotContain("very-secret");
    }

    @Test
    void neverKeepsSecretsInTheAddress() throws Exception {
        String environment = createdId("/api/projects/" + newProject() + "/environments", """
                {"name":"Local","variables":[{"name":"base","value":"%s","secret":false},
                 {"name":"tenant","value":"s3cr/et value","secret":true}]}""".formatted(base));
        send("""
                {"environmentId":"%s","definition":{"method":"GET","url":"{{base}}/orders?tenant={{tenant}}&page=2",
                 "auth":{"type":"API_KEY","keyName":"k","keyValue":"my-api-key","keyIn":"QUERY"}}}""".formatted(environment));

        call(GET, "/api/history").andExpect(jsonPath("$[0].status").value(200))
                .andExpect(jsonPath("$[0].url").value(base + "/orders?tenant=***&page=2&k=***"));
        List<String> stored = jdbc.queryForList("select url || definition from request_history", String.class);
        org.assertj.core.api.Assertions.assertThat(String.join("", stored)).doesNotContain("my-api-key", "s3cr");
    }

    @Test
    void deletesOneOrAll() throws Exception {
        send("{\"definition\":{\"method\":\"GET\",\"url\":\"%s/orders\"}}".formatted(base));
        send("{\"definition\":{\"method\":\"GET\",\"url\":\"%s/orders?page=2\"}}".formatted(base));
        String id = JsonPath.read(call(GET, "/api/history").andReturn().getResponse().getContentAsString(), "$[0].id");

        call(DELETE, "/api/history/" + id).andExpect(status().isNoContent());
        call(GET, "/api/history").andExpect(jsonPath("$", hasSize(1)));
        call(GET, "/api/history/" + id).andExpect(status().isNotFound());

        call(DELETE, "/api/history").andExpect(status().isNoContent());
        call(GET, "/api/history").andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void leavesOutAProjectThatDoesNotExist() throws Exception {
        send("""
                {"projectId":"00000000-0000-0000-0000-000000000000",
                 "definition":{"method":"GET","url":"%s/orders"}}""".formatted(base));
        call(GET, "/api/history").andExpect(jsonPath("$[0].projectId").isEmpty())
                .andExpect(jsonPath("$[0].status").value(200));
    }

    @Test
    void keepsOnlyTheNewest() throws Exception {
        for (int i = 0; i < HistoryService.MAX_ENTRIES + 3; i++) {
            jdbc.update("""
                    insert into request_history (id, name, method, url, definition, created_at, updated_at)
                    values (?, '', 'GET', ?, '{"method":"GET"}', ?, ?)""",
                    "old-" + i, "http://old/" + i, i, i);
        }
        send("{\"definition\":{\"method\":\"GET\",\"url\":\"%s/orders\"}}".formatted(base));
        call(GET, "/api/history").andExpect(jsonPath("$", hasSize(HistoryService.MAX_ENTRIES)))
                .andExpect(jsonPath("$[0].url").value(base + "/orders"));
    }

    private void send(String json) throws Exception {
        call(POST, "/api/requests/send", json).andExpect(status().isOk());
    }
}
