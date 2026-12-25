package com.reqo.transfer;

import com.reqo.check.Check;
import com.reqo.check.Operator;
import com.reqo.check.Source;
import com.reqo.environment.VariableDto;
import com.reqo.request.KeyValue;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestBodySpec;
import com.reqo.request.RequestDefinition;
import com.reqo.request.RequestMethod;
import com.reqo.request.RequestOptions;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Reads OpenAPI 3 and Swagger 2 descriptions: a request for each operation, in a collection for each tag, with
 * {{baseUrl}} and the credentials as variables of a new environment. Bodies come from the examples, or are made up
 * from the schemas. A check for the first success status is added.
 */
final class OpenApiReader {

    static final int MAX_OPERATIONS = 2000;
    private static final List<String> METHODS = List.of("get", "post", "put", "patch", "delete", "head", "options");
    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    private final JsonNode root;
    private final boolean swagger;
    private final Imported result = new Imported();
    private final Map<String, String> variables = new LinkedHashMap<>();
    private final Set<String> secrets = new HashSet<>();
    private final JsonMapper json;

    private OpenApiReader(JsonNode root, JsonMapper json) {
        this.root = root;
        this.swagger = root.has("swagger");
        this.json = json;
    }

    static boolean accepts(JsonNode root) {
        return root.path("openapi").asString("").startsWith("3") || root.path("swagger").asString("").startsWith("2");
    }

    static Imported read(JsonNode root, JsonMapper json) {
        return new OpenApiReader(root, json).read();
    }

    private Imported read() {
        String title = Names.fit(root.path("info").path("title").asString(""), "API");
        result.kind = swagger ? "Swagger 2" : "OpenAPI " + root.path("openapi").asString("");
        variables.put("baseUrl", baseUrl());
        int count = 0;
        for (Map.Entry<String, JsonNode> path : root.path("paths").properties()) {
            JsonNode item = resolve(path.getValue());
            for (String method : METHODS) {
                JsonNode operation = item.path(method);
                if (!operation.isObject()) {
                    continue;
                }
                if (++count > MAX_OPERATIONS) {
                    result.warn("Only the first " + MAX_OPERATIONS + " operations were imported.");
                    break;
                }
                String tag = operation.path("tags").path(0).asString("");
                result.add(tag.isEmpty() ? title : tag, request(path.getKey(), method, item, operation));
            }
        }
        List<VariableDto> list = new ArrayList<>();
        variables.forEach((name, value) -> {
            if (name.matches(com.reqo.common.variables.VariableInterpolator.NAME_PATTERN) && name.length() <= 120) {
                list.add(new VariableDto(name, value, secrets.contains(name)));
            }
        });
        result.environments.add(new Imported.Environment(title, list));
        return result;
    }

    private String baseUrl() {
        if (swagger) {
            String host = root.path("host").asString("");
            if (host.isEmpty()) {
                return root.path("basePath").asString("");
            }
            String scheme = root.path("schemes").path(0).asString("https");
            return scheme + "://" + host + root.path("basePath").asString("").replaceAll("/$", "");
        }
        JsonNode server = root.path("servers").path(0);
        String url = server.path("url").asString("");
        for (Map.Entry<String, JsonNode> variable : server.path("variables").properties()) {
            url = url.replace("{" + variable.getKey() + "}", variable.getValue().path("default").asString(""));
        }
        return url.replaceAll("/$", "");
    }

    private Imported.Request request(String path, String method, JsonNode item, JsonNode operation) {
        String name = operation.path("summary").asString("");
        if (name.isBlank()) {
            name = operation.path("operationId").asString("");
        }
        if (name.isBlank()) {
            name = method.toUpperCase(Locale.ROOT) + " " + path;
        }
        String url = "{{baseUrl}}" + path.replaceAll("\\{([^}/]+)}", "{{$1}}");
        List<KeyValue> params = new ArrayList<>();
        List<KeyValue> headers = new ArrayList<>();
        List<KeyValue> formFields = new ArrayList<>();
        JsonNode bodyParameter = null;
        Map<String, JsonNode> parameters = new LinkedHashMap<>();
        for (JsonNode list : List.of(item.path("parameters"), operation.path("parameters"))) {
            for (JsonNode raw : list) {
                JsonNode parameter = resolve(raw);
                parameters.put(parameter.path("in").asString("") + " " + parameter.path("name").asString(""), parameter);
            }
        }
        for (JsonNode parameter : parameters.values()) {
            String in = parameter.path("in").asString("");
            String parameterName = parameter.path("name").asString("");
            boolean required = parameter.path("required").asBoolean(false);
            String example = sampleText(parameter);
            switch (in) {
                case "query" -> params.add(new KeyValue(parameterName, example, required));
                case "header" -> headers.add(new KeyValue(parameterName, example, required));
                case "path" -> variables.putIfAbsent(parameterName, example);
                case "body" -> bodyParameter = parameter;
                case "formData" -> formFields.add(new KeyValue(parameterName,
                        "file".equals(parameter.path("type").asString("")) ? "" : example, true,
                        "file".equals(parameter.path("type").asString(""))));
                default -> { }
            }
        }
        RequestBodySpec body = swagger ? swaggerBody(operation, bodyParameter, formFields) : body(operation);
        RequestAuth auth = auth(operation);
        List<Check> checks = new ArrayList<>();
        for (Map.Entry<String, JsonNode> response : operation.path("responses").properties()) {
            if (response.getKey().matches("2\\d\\d")) {
                checks.add(new Check(Source.STATUS, "", Operator.EQUALS, response.getKey()));
                break;
            }
        }
        return new Imported.Request(Names.fit(name, "Request"), new RequestDefinition(
                RequestMethod.valueOf(method.toUpperCase(Locale.ROOT)), url, params, headers, auth, body, checks,
                RequestOptions.DEFAULT));
    }

    private RequestBodySpec body(JsonNode operation) {
        JsonNode requestBody = resolve(operation.path("requestBody"));
        JsonNode content = requestBody.path("content");
        for (Map.Entry<String, JsonNode> entry : content.properties()) {
            String type = entry.getKey().toLowerCase(Locale.ROOT);
            JsonNode media = entry.getValue();
            if (type.contains("json")) {
                return new RequestBodySpec(RequestBodySpec.Type.JSON, pretty(example(media)), List.of(), "");
            }
            if (type.equals("application/x-www-form-urlencoded") || type.equals("multipart/form-data")) {
                List<KeyValue> fields = new ArrayList<>();
                JsonNode schema = resolve(media.path("schema"));
                for (Map.Entry<String, JsonNode> property : schema.path("properties").properties()) {
                    JsonNode propertySchema = resolve(property.getValue());
                    boolean file = "binary".equals(propertySchema.path("format").asString(""));
                    fields.add(new KeyValue(property.getKey(), file ? "" : text(sample(propertySchema, 0, new HashSet<>())),
                            true, file && type.startsWith("multipart")));
                }
                return new RequestBodySpec(type.startsWith("multipart") ? RequestBodySpec.Type.MULTIPART
                        : RequestBodySpec.Type.FORM_URLENCODED, "", fields, "");
            }
            if (type.startsWith("text/") || type.contains("xml")) {
                JsonNode example = example(media);
                return new RequestBodySpec(RequestBodySpec.Type.TEXT, example.isString() ? example.asString() : "", List.of(), "");
            }
        }
        return RequestBodySpec.NONE;
    }

    private RequestBodySpec swaggerBody(JsonNode operation, JsonNode bodyParameter, List<KeyValue> formFields) {
        if (bodyParameter != null) {
            JsonNode example = sample(bodyParameter.path("schema"), 0, new HashSet<>());
            return new RequestBodySpec(RequestBodySpec.Type.JSON, pretty(example), List.of(), "");
        }
        if (!formFields.isEmpty()) {
            boolean multipart = formFields.stream().anyMatch(KeyValue::file)
                    || operation.path("consumes").toString().contains("multipart");
            return new RequestBodySpec(multipart ? RequestBodySpec.Type.MULTIPART : RequestBodySpec.Type.FORM_URLENCODED,
                    "", formFields, "");
        }
        return RequestBodySpec.NONE;
    }

    /** The credentials of the first security scheme the operation, or the whole API, asks for. */
    private RequestAuth auth(JsonNode operation) {
        JsonNode security = operation.has("security") ? operation.path("security") : root.path("security");
        JsonNode schemes = swagger ? root.path("securityDefinitions") : root.path("components").path("securitySchemes");
        for (JsonNode requirement : security) {
            for (Map.Entry<String, JsonNode> entry : requirement.properties()) {
                JsonNode scheme = resolve(schemes.path(entry.getKey()));
                String type = scheme.path("type").asString("");
                String httpScheme = scheme.path("scheme").asString("").toLowerCase(Locale.ROOT);
                if ("http".equals(type) && "bearer".equals(httpScheme)) {
                    secret("token");
                    return new RequestAuth(RequestAuth.Type.BEARER, "{{token}}", "", "", "", "", RequestAuth.KeyIn.HEADER, null);
                }
                if ("basic".equals(type) || "http".equals(type) && "basic".equals(httpScheme)) {
                    variables.putIfAbsent("username", "");
                    secret("password");
                    return new RequestAuth(RequestAuth.Type.BASIC, "", "{{username}}", "{{password}}", "", "",
                            RequestAuth.KeyIn.HEADER, null);
                }
                if ("apiKey".equals(type)) {
                    String in = scheme.path("in").asString("header");
                    if ("cookie".equals(in)) {
                        result.warn("API keys sent in cookies were left out. Add them as a Cookie header.");
                        continue;
                    }
                    secret("apiKey");
                    return new RequestAuth(RequestAuth.Type.API_KEY, "", "", "", scheme.path("name").asString(""),
                            "{{apiKey}}", "query".equals(in) ? RequestAuth.KeyIn.QUERY : RequestAuth.KeyIn.HEADER, null);
                }
                if ("oauth2".equals(type)) {
                    String tokenUrl = swagger ? scheme.path("tokenUrl").asString("")
                            : scheme.path("flows").path("clientCredentials").path("tokenUrl").asString(
                                    scheme.path("flows").path("password").path("tokenUrl").asString(""));
                    boolean password = swagger ? "password".equals(scheme.path("flow").asString(""))
                            : !scheme.path("flows").has("clientCredentials") && scheme.path("flows").has("password");
                    if (tokenUrl.isEmpty()) {
                        result.warn("OAuth 2.0 flows that need a browser sign-in were left out.");
                        continue;
                    }
                    variables.putIfAbsent("clientId", "");
                    secret("clientSecret");
                    if (password) {
                        variables.putIfAbsent("username", "");
                        secret("password");
                    }
                    return new RequestAuth(RequestAuth.Type.OAUTH2, "", password ? "{{username}}" : "",
                            password ? "{{password}}" : "", "", "", RequestAuth.KeyIn.HEADER, new RequestAuth.OAuth2(
                                    password ? RequestAuth.OAuth2.Grant.PASSWORD : RequestAuth.OAuth2.Grant.CLIENT_CREDENTIALS,
                                    tokenUrl, "{{clientId}}", "{{clientSecret}}", String.join(" ", entry.getValue().valueStream()
                                            .map(scope -> scope.asString("")).toList()),
                                    RequestAuth.OAuth2.ClientIn.HEADER));
                }
            }
        }
        return RequestAuth.NONE;
    }

    private void secret(String name) {
        variables.putIfAbsent(name, "");
        secrets.add(name);
    }

    // --- examples

    private JsonNode example(JsonNode media) {
        if (media.has("example")) {
            return media.path("example");
        }
        for (JsonNode example : media.path("examples")) {
            JsonNode value = resolve(example).path("value");
            if (!value.isMissingNode()) {
                return value;
            }
        }
        return sample(media.path("schema"), 0, new HashSet<>());
    }

    private String sampleText(JsonNode parameter) {
        if (parameter.has("example")) {
            return text(parameter.path("example"));
        }
        JsonNode schema = swagger ? parameter : resolve(parameter.path("schema"));
        if (schema.has("default") || schema.has("enum") || schema.has("example")) {
            return text(sample(schema, 0, new HashSet<>()));
        }
        return "";
    }

    /** A value that fits the schema: its example, default or first allowed value, or one made up from its type. */
    private JsonNode sample(JsonNode schema, int depth, Set<String> seen) {
        String ref = schema.path("$ref").asString("");
        if (!ref.isEmpty()) {
            if (!seen.add(ref) || depth > 8) {
                return NODES.nullNode();
            }
            JsonNode value = sample(resolve(schema), depth + 1, seen);
            seen.remove(ref);
            return value;
        }
        if (depth > 8) {
            return NODES.nullNode();
        }
        for (String field : List.of("example", "default", "const")) {
            if (schema.has(field)) {
                return schema.path(field);
            }
        }
        if (schema.path("enum").isArray() && !schema.path("enum").isEmpty()) {
            return schema.path("enum").path(0);
        }
        if (schema.path("allOf").isArray()) {
            ObjectNode merged = NODES.objectNode();
            for (JsonNode part : schema.path("allOf")) {
                JsonNode value = sample(part, depth + 1, seen);
                if (value instanceof ObjectNode object) {
                    merged.setAll(object);
                }
            }
            return merged;
        }
        for (String field : List.of("oneOf", "anyOf")) {
            if (schema.path(field).isArray() && !schema.path(field).isEmpty()) {
                return sample(schema.path(field).path(0), depth + 1, seen);
            }
        }
        JsonNode typeNode = schema.path("type");
        String type = typeNode.isArray() ? typeNode.path(0).asString("") : typeNode.asString("");
        if (type.isEmpty()) {
            type = schema.has("properties") ? "object" : schema.has("items") ? "array" : "";
        }
        return switch (type) {
            case "object" -> {
                ObjectNode object = NODES.objectNode();
                for (Map.Entry<String, JsonNode> property : schema.path("properties").properties()) {
                    if (!property.getValue().path("readOnly").asBoolean(false)) {
                        object.set(property.getKey(), sample(property.getValue(), depth + 1, seen));
                    }
                }
                yield object;
            }
            case "array" -> {
                ArrayNode array = NODES.arrayNode();
                array.add(sample(schema.path("items"), depth + 1, seen));
                yield array;
            }
            case "integer" -> NODES.numberNode(0);
            case "number" -> NODES.numberNode(0.0);
            case "boolean" -> NODES.booleanNode(false);
            case "string" -> NODES.stringNode(switch (schema.path("format").asString("")) {
                case "date-time" -> "2026-01-01T00:00:00Z";
                case "date" -> "2026-01-01";
                case "email" -> "user@example.com";
                case "uuid" -> "00000000-0000-0000-0000-000000000000";
                case "uri", "url" -> "https://example.com";
                default -> "string";
            });
            default -> NODES.nullNode();
        };
    }

    /** Follows a local $ref such as #/components/schemas/Pet, a few times at most. */
    private JsonNode resolve(JsonNode node) {
        JsonNode current = node;
        for (int hops = 0; hops < 10 && current.has("$ref"); hops++) {
            String ref = current.path("$ref").asString("");
            if (!ref.startsWith("#/")) {
                result.warn("References to other files, such as " + ref + ", were left out.");
                return NODES.missingNode();
            }
            current = root.at(ref.substring(1));
        }
        return current;
    }

    private String pretty(JsonNode value) {
        return value.isMissingNode() || value.isNull() ? "" : PrettyJson.write(json, value);
    }

    private static String text(JsonNode value) {
        return value.isString() ? value.asString() : value.isMissingNode() || value.isNull() ? "" : value.toString();
    }
}
