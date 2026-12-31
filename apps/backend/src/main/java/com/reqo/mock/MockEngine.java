package com.reqo.mock;

import com.reqo.mock.MockDefinition.Answer;
import com.reqo.mock.MockDefinition.Header;
import com.reqo.mock.MockDefinition.Resource;
import com.reqo.mock.MockDefinition.Route;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** Decides what a mock answers. Has no network code, so that all of it can be tested directly. */
final class MockEngine {

    /** @param headers with lower-case names */
    record Request(String method, String path, String query, Map<String, String> headers, String body) {}

    /** @param matched what answered, such as "GET /users/:id", or null when nothing did */
    record Reply(int status, List<Header> headers, String body, int delayMs, String matched) {}

    static final int MAX_ITEMS = 10_000;

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{\\{\\s*([a-z]+)(?:\\.([^}]*?))?\\s*}}");

    private MockEngine() {}

    static Reply answer(MockDefinition definition, String scenarioId, ResourceStore store, Request request) {
        String path = normalize(request.path());
        for (Route route : definition.routes()) {
            Map<String, String> params = matchPath(route.path(), path);
            if (params != null && methodMatches(route.method(), request.method())) {
                Answer answer = route.variants().stream()
                        .filter(variant -> variant.scenarioId().equals(scenarioId))
                        .map(MockDefinition.Variant::response)
                        .findFirst()
                        .orElse(route.response());
                return render(answer, request, params, route.method() + " " + route.path());
            }
        }
        for (Resource resource : definition.resources()) {
            if (path.equals(resource.path()) || path.startsWith(resource.path() + "/")) {
                String rest = path.substring(resource.path().length());
                if (rest.isEmpty() || rest.indexOf('/', 1) < 0) {
                    String id = rest.isEmpty() ? null : decode(rest.substring(1));
                    return resource(resource, store, request, id);
                }
            }
        }
        return json(404, error("No route of this mock matches " + request.method() + " " + path + "."), null);
    }

    // ------------------------------------------------------------------ routes

    private static boolean methodMatches(String routeMethod, String method) {
        return routeMethod.equals("ANY") || routeMethod.equals(method) || (routeMethod.equals("GET") && method.equals("HEAD"));
    }

    /** Gives the path's parameters, or null if it does not match. */
    static Map<String, String> matchPath(String pattern, String path) {
        String[] wanted = normalize(pattern).split("/", -1);
        String[] given = path.split("/", -1);
        Map<String, String> params = new LinkedHashMap<>();
        for (int i = 0; i < wanted.length; i++) {
            if (wanted[i].equals("*") && i == wanted.length - 1) {
                return params;
            }
            if (i >= given.length) {
                return null;
            }
            if (wanted[i].startsWith(":") && wanted[i].length() > 1 && !given[i].isEmpty()) {
                params.put(wanted[i].substring(1), decode(given[i]));
            } else if (!wanted[i].equals(given[i])) {
                return null;
            }
        }
        return wanted.length == given.length ? params : null;
    }

    private static String normalize(String path) {
        return path.length() > 1 && path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
    }

    private static Reply render(Answer answer, Request request, Map<String, String> params, String matched) {
        List<Header> headers = new ArrayList<>(answer.headers());
        if (headers.stream().noneMatch(header -> header.name().equalsIgnoreCase("Content-Type")) && !answer.body().isEmpty()) {
            String trimmed = answer.body().strip();
            headers.add(new Header("Content-Type", trimmed.startsWith("{") || trimmed.startsWith("[")
                    ? "application/json" : "text/plain; charset=utf-8"));
        }
        boolean isJson = headers.stream().anyMatch(header ->
                header.name().equalsIgnoreCase("Content-Type") && header.value().toLowerCase(Locale.ROOT).contains("json"));
        Values values = new Values(request, params);
        List<Header> filled = headers.stream()
                .map(header -> new Header(header.name(), fill(header.value(), values, false).replaceAll("[\\r\\n]", " ")))
                .toList();
        return new Reply(answer.status(), filled, fill(answer.body(), values, isJson), answer.delayMs(), matched);
    }

    /** Fills in the placeholders. In JSON, a value is escaped, so that it can stand between quotes. */
    static String fill(String text, Values values, boolean isJson) {
        if (!text.contains("{{")) {
            return text;
        }
        Matcher matcher = PLACEHOLDER.matcher(text);
        StringBuilder result = new StringBuilder();
        while (matcher.find()) {
            String value = values.get(matcher.group(1), matcher.group(2));
            if (value == null) {
                value = "";
            } else if (isJson) {
                String quoted = JSON.writeValueAsString(value);
                value = quoted.substring(1, quoted.length() - 1);
            }
            matcher.appendReplacement(result, Matcher.quoteReplacement(value));
        }
        matcher.appendTail(result);
        return result.toString();
    }

    /** What placeholders can name. */
    static final class Values {
        private final Request request;
        private final Map<String, String> params;
        private Map<String, String> query;
        private JsonNode body;

        Values(Request request, Map<String, String> params) {
            this.request = request;
            this.params = params;
        }

        String get(String source, String name) {
            return switch (source) {
                case "path" -> name == null ? request.path() : params.get(name);
                case "query" -> name == null ? request.query() : query().get(name);
                case "header" -> name == null ? null : request.headers().get(name.toLowerCase(Locale.ROOT));
                case "body" -> name == null ? request.body() : bodyValue(name);
                case "method" -> request.method();
                case "uuid" -> UUID.randomUUID().toString();
                case "now" -> Instant.now().toString();
                case "timestamp" -> String.valueOf(System.currentTimeMillis());
                default -> null;
            };
        }

        private Map<String, String> query() {
            if (query == null) {
                query = parseQuery(request.query());
            }
            return query;
        }

        private String bodyValue(String path) {
            if (body == null) {
                body = parse(request.body());
            }
            JsonNode node = body;
            for (String part : path.split("\\.")) {
                if (node == null) {
                    return null;
                }
                node = node.isArray() && part.matches("\\d{1,9}") ? node.get(Integer.parseInt(part)) : node.get(part);
            }
            if (node == null || node.isMissingNode() || node.isNull()) {
                return null;
            }
            return node.isString() ? node.asString() : node.toString();
        }
    }

    static Map<String, String> parseQuery(String query) {
        Map<String, String> values = new LinkedHashMap<>();
        if (query == null || query.isEmpty()) {
            return values;
        }
        for (String pair : query.split("&")) {
            if (pair.isEmpty()) {
                continue;
            }
            int equals = pair.indexOf('=');
            values.putIfAbsent(decode(equals < 0 ? pair : pair.substring(0, equals)),
                    equals < 0 ? "" : decode(pair.substring(equals + 1)));
        }
        return values;
    }

    private static String decode(String text) {
        try {
            return URLDecoder.decode(text.replace("+", "%2B"), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return text;
        }
    }

    private static JsonNode parse(String text) {
        try {
            return text == null || text.isBlank() ? null : JSON.readTree(text);
        } catch (JacksonException e) {
            return null;
        }
    }

    // ------------------------------------------------------------------ resources

    private static Reply resource(Resource resource, ResourceStore store, Request request, String id) {
        String matched = "Resource " + resource.path();
        String method = request.method().equals("HEAD") ? "GET" : request.method();
        synchronized (store) {
            List<ObjectNode> items = store.items(resource);
            if (id == null) {
                return switch (method) {
                    case "GET" -> json(200, list(items, parseQuery(request.query())), matched);
                    case "POST" -> create(resource, items, request, matched);
                    default -> notAllowed("GET, POST", matched);
                };
            }
            int index = indexOf(resource, items, id);
            if (index < 0 && !method.equals("PUT")) {
                return method.matches("GET|PATCH|DELETE")
                        ? json(404, error("There is no item with " + resource.idField() + " " + id + "."), matched)
                        : notAllowed("GET, PUT, PATCH, DELETE", matched);
            }
            switch (method) {
                case "GET":
                    return json(200, items.get(index), matched);
                case "DELETE":
                    items.remove(index);
                    return new Reply(204, List.of(), "", 0, matched);
                case "PUT":
                case "PATCH":
                    ObjectNode given = object(request.body());
                    if (given == null) {
                        return json(400, error("Send a JSON object."), matched);
                    }
                    // The id stays what the path says, whatever the body says.
                    JsonNode itemId = index < 0 ? idNode(id) : items.get(index).get(resource.idField());
                    ObjectNode item = method.equals("PUT") || index < 0 ? given : items.get(index);
                    if (method.equals("PATCH")) {
                        given.properties().forEach(field -> item.set(field.getKey(), field.getValue()));
                    }
                    item.set(resource.idField(), itemId);
                    if (index < 0) {
                        if (items.size() >= MAX_ITEMS) {
                            return tooMany(matched);
                        }
                        items.add(item);
                        return json(201, item, matched);
                    }
                    items.set(index, item);
                    return json(200, item, matched);
                default:
                    return notAllowed("GET, PUT, PATCH, DELETE", matched);
            }
        }
    }

    private static ArrayNode list(List<ObjectNode> items, Map<String, String> filters) {
        ArrayNode result = JSON.createArrayNode();
        for (ObjectNode item : items) {
            boolean matches = filters.entrySet().stream().allMatch(filter -> {
                JsonNode value = item.get(filter.getKey());
                return value != null && (value.isString() ? value.asString() : value.toString()).equals(filter.getValue());
            });
            if (matches) {
                result.add(item);
            }
        }
        return result;
    }

    private static Reply create(Resource resource, List<ObjectNode> items, Request request, String matched) {
        ObjectNode item = object(request.body());
        if (item == null) {
            return json(400, error("Send a JSON object."), matched);
        }
        JsonNode given = item.get(resource.idField());
        if (given != null && !given.isNull()) {
            if (indexOf(resource, items, text(given)) >= 0) {
                return json(409, error("There is an item with " + resource.idField() + " " + text(given) + " already."), matched);
            }
        } else {
            item.set(resource.idField(), nextId(resource, items));
        }
        if (items.size() >= MAX_ITEMS) {
            return tooMany(matched);
        }
        items.add(item);
        Reply reply = json(201, item, matched);
        List<Header> headers = new ArrayList<>(reply.headers());
        headers.add(new Header("Location", resource.path() + "/" + text(item.get(resource.idField()))));
        return new Reply(201, headers, reply.body(), 0, matched);
    }

    /** One more than the largest number, or a UUID where the ids are not numbers. */
    private static JsonNode nextId(Resource resource, List<ObjectNode> items) {
        long largest = 0;
        for (ObjectNode item : items) {
            JsonNode id = item.get(resource.idField());
            if (id == null || id.isNull()) {
                continue;
            }
            if (!id.isIntegralNumber()) {
                return JSON.getNodeFactory().stringNode(UUID.randomUUID().toString());
            }
            largest = Math.max(largest, id.asLong());
        }
        return JSON.getNodeFactory().numberNode(largest + 1);
    }

    private static JsonNode idNode(String id) {
        return id.matches("-?\\d{1,18}") ? JSON.getNodeFactory().numberNode(Long.parseLong(id))
                : JSON.getNodeFactory().stringNode(id);
    }

    private static int indexOf(Resource resource, List<ObjectNode> items, String id) {
        for (int i = 0; i < items.size(); i++) {
            JsonNode value = items.get(i).get(resource.idField());
            if (value != null && text(value).equals(id)) {
                return i;
            }
        }
        return -1;
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.asString() : node.toString();
    }

    private static ObjectNode object(String body) {
        JsonNode node = parse(body);
        return node instanceof ObjectNode object ? object : null;
    }

    private static Reply notAllowed(String allowed, String matched) {
        Reply reply = json(405, error("Use " + allowed + " here."), matched);
        List<Header> headers = new ArrayList<>(reply.headers());
        headers.add(new Header("Allow", allowed));
        return new Reply(405, headers, reply.body(), 0, matched);
    }

    private static Reply tooMany(String matched) {
        return json(413, error("A resource of a mock holds up to " + MAX_ITEMS + " items."), matched);
    }

    private static ObjectNode error(String message) {
        return JSON.createObjectNode().put("error", message);
    }

    private static Reply json(int status, JsonNode body, String matched) {
        return new Reply(status, List.of(new Header("Content-Type", "application/json")), JSON.writeValueAsString(body), 0,
                matched);
    }
}
