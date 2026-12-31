package com.reqo.transfer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import com.reqo.support.ApiTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** Projects as plain files, and OpenAPI and Postman files. */
class TransferApiTest extends ApiTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void writesAProjectAsFilesWithoutSecretsAndReadsItBack() throws Exception {
        String project = newProject();
        String collection = createdId("/api/projects/" + project + "/collections", "{\"name\":\"Shop API\"}");
        String request = createdId("/api/collections/" + collection + "/requests", """
                {"name":"Sign in","definition":{"method":"POST","url":"{{baseUrl}}/login",
                 "headers":[{"name":"Authorization","value":"Bearer real-secret","enabled":true},
                            {"name":"Accept","value":"application/json","enabled":true}],
                 "auth":{"type":"BASIC","username":"ann","password":"hunter2"},
                 "body":{"type":"MULTIPART","fields":[{"name":"photo","value":"C:/secret.png","enabled":true,"file":true}]}}}""");
        createdId("/api/collections/" + collection + "/requests", """
                {"name":"Me","definition":{"method":"GET","url":"{{baseUrl}}/me","auth":{"type":"BEARER","token":"{{token}}"}}}""");
        createdId("/api/projects/" + project + "/environments", """
                {"name":"Local","variables":[{"name":"baseUrl","value":"http://localhost","secret":false},
                 {"name":"token","value":"abc","secret":true}]}""");
        String workflow = createdId("/api/projects/" + project + "/workflows", "{\"name\":\"Sign in flow\"}");
        call(PUT, "/api/workflows/" + workflow, """
                {"name":"Sign in flow","nodes":[{"id":"a","name":"","x":0,"y":0,"config":{"type":"HTTP_REQUEST","requestId":"%s"}}],"edges":[]}"""
                .formatted(request)).andExpect(status().isOk());
        createdId("/api/projects/" + project + "/mocks", """
                {"name":"Users","port":4100,"definition":{"routes":[],"resources":[],"scenarios":[],"cors":false}}""");

        String body = call(GET, "/api/projects/" + project + "/files").andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Map<String, String>> files = JsonPath.read(body, "$.files");
        assertThat(files).extracting(file -> file.get("path")).containsExactly("reqo.json",
                "collections/shop-api/collection.json", "collections/shop-api/sign-in.json", "collections/shop-api/me.json",
                "environments/local.json", "workflows/sign-in-flow.json", "mocks/users.json");
        assertThat(body).doesNotContain("hunter2").doesNotContain("real-secret").doesNotContain("secret.png")
                .doesNotContain("\"abc\"").contains("{{token}}").contains("http://localhost");
        assertThat(files.get(2).get("content")).contains("\n  \"name\" : \"Sign in\"").endsWith("}\n");

        String imported = call(POST, "/api/projects/import", body).andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Test project 2"))
                // The project of the same name lends its secret values, which the files leave out.
                .andExpect(jsonPath("$.secretsKept").value(1)).andExpect(jsonPath("$.keptFrom").value("Test project"))
                .andReturn().getResponse().getContentAsString();
        String copy = JsonPath.read(imported, "$.id");
        String requests = call(GET, "/api/projects/" + copy + "/requests").andExpect(jsonPath("$", hasSize(2)))
                .andReturn().getResponse().getContentAsString();
        List<String> signIn = JsonPath.read(requests, "$[?(@.name == 'Sign in')].id");
        String newRequest = signIn.getFirst();
        call(GET, "/api/requests/" + newRequest).andExpect(jsonPath("$.definition.auth.username").value("ann"))
                .andExpect(jsonPath("$.definition.auth.password").value(""))
                .andExpect(jsonPath("$.definition.body.fields[0].file").value(true))
                .andExpect(jsonPath("$.definition.body.fields[0].value").value(""));
        String workflows = call(GET, "/api/projects/" + copy + "/workflows").andReturn().getResponse().getContentAsString();
        call(GET, "/api/workflows/" + JsonPath.read(workflows, "$[0].id"))
                .andExpect(jsonPath("$.nodes[0].config.requestId").value(newRequest))
                .andExpect(jsonPath("$.problems", hasSize(0)));
        call(GET, "/api/projects/" + copy + "/environments")
                .andExpect(jsonPath("$[0].variables[1].secret").value(true))
                .andExpect(jsonPath("$[0].variables[1].value").value("abc"));

        // Without a project of that name, secrets stay empty.
        // In the JSON of the files, the content of reqo.json is a string, with its quotes escaped.
        String renamed = body.replace("\\\"name\\\" : \\\"Test project\\\"", "\\\"name\\\" : \\\"Elsewhere\\\"");
        assertThat(renamed).isNotEqualTo(body);
        String other = call(POST, "/api/projects/import", renamed).andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Elsewhere")).andExpect(jsonPath("$.secretsKept").value(0))
                .andReturn().getResponse().getContentAsString();
        call(GET, "/api/projects/" + JsonPath.read(other, "$.id") + "/environments")
                .andExpect(jsonPath("$[0].variables[1].value").value(""));
        call(GET, "/api/projects/" + copy + "/mocks").andExpect(jsonPath("$[0].port").value(4100));
    }

    @Test
    void refusesFilesThatAreNotAProject() throws Exception {
        call(POST, "/api/projects/import", "{\"files\":[{\"path\":\"a.json\",\"content\":\"{}\"}]}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Choose a folder exported from Reqo. It has a reqo.json file."));
        call(POST, "/api/projects/import", """
                {"files":[{"path":"reqo.json","content":"{\\"format\\":\\"reqo-project\\",\\"version\\":1,\\"name\\":\\"X\\"}"},
                 {"path":"../evil.json","content":"{}"}]}""")
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_IMPORT"));
        String before = call(GET, "/api/projects").andReturn().getResponse().getContentAsString();
        call(POST, "/api/projects/import", """
                {"files":[{"path":"reqo.json","content":"{\\"format\\":\\"reqo-project\\",\\"version\\":1,\\"name\\":\\"Half\\"}"},
                 {"path":"environments/bad.json","content":"{\\"name\\":\\"Bad\\",\\"variables\\":[{\\"name\\":\\"1x\\"}]}"}]}""")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.startsWith("environments/bad.json: Start names with a letter")));
        // Nothing of the failed import was kept.
        assertThat(call(GET, "/api/projects").andReturn().getResponse().getContentAsString()).isEqualTo(before);
    }

    @Test
    void importsAnOpenApiFileInYaml() throws Exception {
        String project = newProject();
        String yaml = """
                openapi: 3.0.3
                info: {title: Pet Store, version: "1"}
                servers: [{url: "https://{region}.pets.test/v1/", variables: {region: {default: eu}}}]
                security: [{bearer: []}]
                components:
                  securitySchemes:
                    bearer: {type: http, scheme: bearer}
                    key: {type: apiKey, in: query, name: api_key}
                  schemas:
                    Pet:
                      type: object
                      properties:
                        id: {type: integer, readOnly: true}
                        name: {type: string, example: Rex}
                        born: {type: string, format: date}
                        tags: {type: array, items: {$ref: "#/components/schemas/Tag"}}
                        parent: {$ref: "#/components/schemas/Pet"}
                    Tag: {type: object, properties: {label: {type: string, enum: [good, calm]}}}
                paths:
                  /pets:
                    get:
                      tags: [pets]
                      summary: List pets
                      parameters:
                        - {name: limit, in: query, required: true, schema: {type: integer, default: 20}}
                        - {name: X-Trace, in: header, schema: {type: string}}
                      responses: {"200": {description: ok}}
                    post:
                      tags: [pets]
                      operationId: addPet
                      requestBody: {content: {application/json: {schema: {$ref: "#/components/schemas/Pet"}}}}
                      responses: {"201": {description: made}}
                  /pets/{petId}:
                    delete:
                      security: [{key: []}]
                      parameters: [{name: petId, in: path, required: true, schema: {type: string}}]
                      responses: {"204": {description: gone}}
                """;
        String result = call(POST, "/api/projects/" + project + "/import", json.writeValueAsString(Map.of("text", yaml)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.kind").value("OpenAPI 3.0.3"))
                .andExpect(jsonPath("$.requests").value(3)).andExpect(jsonPath("$.collectionIds", hasSize(2)))
                .andReturn().getResponse().getContentAsString();
        call(GET, "/api/requests/" + JsonPath.read(result, "$.firstRequestId"))
                .andExpect(jsonPath("$.name").value("List pets"))
                .andExpect(jsonPath("$.definition.url").value("{{baseUrl}}/pets"))
                .andExpect(jsonPath("$.definition.params[0].name").value("limit"))
                .andExpect(jsonPath("$.definition.params[0].value").value("20"))
                .andExpect(jsonPath("$.definition.params[0].enabled").value(true))
                .andExpect(jsonPath("$.definition.headers[0].enabled").value(false))
                .andExpect(jsonPath("$.definition.auth.type").value("BEARER"))
                .andExpect(jsonPath("$.definition.auth.token").value("{{token}}"))
                .andExpect(jsonPath("$.definition.checks[0].expected").value("200"));
        String requests = call(GET, "/api/projects/" + project + "/requests").andReturn().getResponse().getContentAsString();
        List<String> ids = JsonPath.read(requests, "$[?(@.name == 'addPet')].id");
        String add = call(GET, "/api/requests/" + ids.getFirst()).andExpect(jsonPath("$.definition.body.type").value("JSON"))
                .andReturn().getResponse().getContentAsString();
        String sample = JsonPath.read(add, "$.definition.body.text");
        assertThat(json.readTree(sample).toString())
                .isEqualTo("{\"name\":\"Rex\",\"born\":\"2026-01-01\",\"tags\":[{\"label\":\"good\"}],\"parent\":null}");
        List<String> deletes = JsonPath.read(requests, "$[?(@.method == 'DELETE')].id");
        call(GET, "/api/requests/" + deletes.getFirst())
                .andExpect(jsonPath("$.name").value("DELETE /pets/{petId}"))
                .andExpect(jsonPath("$.definition.url").value("{{baseUrl}}/pets/{{petId}}"))
                .andExpect(jsonPath("$.definition.auth.type").value("API_KEY"))
                .andExpect(jsonPath("$.definition.auth.keyIn").value("QUERY"));
        call(GET, "/api/projects/" + project + "/environments")
                .andExpect(jsonPath("$[0].name").value("Pet Store"))
                .andExpect(jsonPath("$[0].variables[0].value").value("https://eu.pets.test/v1"))
                .andExpect(jsonPath("$[?(@.name == 'Pet Store')].variables[?(@.name == 'token')].secret").value(true));
    }

    @Test
    void importsAPostmanCollectionAndEnvironment() throws Exception {
        String project = newProject();
        String collection = """
                {"info":{"name":"Shop","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
                 "auth":{"type":"bearer","bearer":[{"key":"token","value":"{{token}}","type":"string"}]},
                 "variable":[{"key":"baseUrl","value":"https://shop.test"}],
                 "event":[{"listen":"prerequest","script":{"exec":["pm.environment.set('x', 1)"]}}],
                 "item":[
                  {"name":"Health","request":"https://shop.test/health"},
                  {"name":"Orders","item":[
                    {"name":"Get order","request":{"method":"GET","url":{"raw":"{{baseUrl}}/orders/:id?expand=items&debug=1",
                      "query":[{"key":"expand","value":"items"},{"key":"debug","value":"1","disabled":true}],
                      "variable":[{"key":"id","value":""}]},
                      "header":[{"key":"Accept","value":"application/json"}]}},
                    {"name":"Admin","auth":{"type":"basic","basic":[{"key":"username","value":"root"},{"key":"password","value":"pw"}]},
                     "item":[{"name":"Refund","request":{"method":"POST","url":"{{baseUrl}}/refunds",
                       "body":{"mode":"formdata","formdata":[{"key":"receipt","type":"file","src":"/home/me/r.pdf"},{"key":"note","value":"late"}]},
                       "auth":{"type":"inherit"}}}]}]}]}""";
        String result = call(POST, "/api/projects/" + project + "/import", json.writeValueAsString(Map.of("text", collection)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.kind").value("Postman collection"))
                .andExpect(jsonPath("$.requests").value(3)).andExpect(jsonPath("$.collectionIds", hasSize(2)))
                .andExpect(jsonPath("$.warnings[0]").value(org.hamcrest.Matchers.startsWith("Choose the files of “Admin / Refund”")))
                .andExpect(jsonPath("$.warnings[1]").value(org.hamcrest.Matchers.startsWith("1 script was left out.")))
                .andReturn().getResponse().getContentAsString();
        call(GET, "/api/requests/" + JsonPath.read(result, "$.firstRequestId"))
                .andExpect(jsonPath("$.definition.url").value("https://shop.test/health"))
                .andExpect(jsonPath("$.definition.auth.type").value("BEARER"));
        String requests = call(GET, "/api/projects/" + project + "/requests").andReturn().getResponse().getContentAsString();
        List<String> get = JsonPath.read(requests, "$[?(@.name == 'Get order')].id");
        call(GET, "/api/requests/" + get.getFirst())
                .andExpect(jsonPath("$.definition.url").value("{{baseUrl}}/orders/{{id}}"))
                .andExpect(jsonPath("$.definition.params[1].enabled").value(false))
                .andExpect(jsonPath("$.definition.headers[0].value").value("application/json"));
        List<String> refund = JsonPath.read(requests, "$[?(@.name == 'Admin / Refund')].id");
        call(GET, "/api/requests/" + refund.getFirst())
                .andExpect(jsonPath("$.definition.auth.type").value("BASIC"))
                .andExpect(jsonPath("$.definition.auth.username").value("root"))
                .andExpect(jsonPath("$.definition.body.type").value("MULTIPART"))
                .andExpect(jsonPath("$.definition.body.fields[0].file").value(true))
                .andExpect(jsonPath("$.definition.body.fields[0].value").value(""));

        String environment = """
                {"name":"Staging","_postman_variable_scope":"environment","values":[
                 {"key":"baseUrl","value":"https://staging.shop.test","enabled":true},
                 {"key":"token","value":"s3cr3t","type":"secret","enabled":true},
                 {"key":"old","value":"x","enabled":false}]}""";
        call(POST, "/api/projects/" + project + "/import", json.writeValueAsString(Map.of("text", environment)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.requests").value(0));
        call(GET, "/api/projects/" + project + "/environments")
                .andExpect(jsonPath("$[1].name").value("Staging"))
                .andExpect(jsonPath("$[1].variables", hasSize(2)))
                .andExpect(jsonPath("$[1].variables[1].secret").value(true));

        call(POST, "/api/projects/" + project + "/import", "{\"text\":\"{\\\"hello\\\":1}\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("This is not an OpenAPI, Swagger or Postman file."));
        call(POST, "/api/projects/" + project + "/import", "{\"text\":\"swagger: '1.2'\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Reqo reads OpenAPI 3 and Swagger 2. This file is version 1.2."));
    }
}
