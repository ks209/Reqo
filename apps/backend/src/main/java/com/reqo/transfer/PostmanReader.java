package com.reqo.transfer;

import com.reqo.environment.VariableDto;
import com.reqo.request.KeyValue;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestBodySpec;
import com.reqo.request.RequestDefinition;
import com.reqo.request.RequestMethod;
import com.reqo.request.RequestOptions;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * Reads Postman collections (v2.0 and v2.1) and environments. Top-level folders become collections, and deeper folders
 * go in front of request names. Requests without credentials take those of their folder or collection, as in
 * Postman. Postman variables use {{name}} like Reqo, so they carry over; collection variables become an environment.
 * Scripts are left out, since Reqo runs no scripts.
 */
final class PostmanReader {

    static final int MAX_REQUESTS = 5000;

    private final Imported result = new Imported();
    private int scripts;

    private PostmanReader() {}

    static boolean acceptsCollection(JsonNode root) {
        return root.path("info").path("schema").asString("").contains("getpostman.com/json/collection/v2");
    }

    static boolean acceptsOldCollection(JsonNode root) {
        return root.path("requests").isArray() && root.has("order");
    }

    static boolean acceptsEnvironment(JsonNode root) {
        return root.path("values").isArray() && root.has("name")
                && (root.has("_postman_variable_scope") || !root.has("info"));
    }

    static Imported readCollection(JsonNode root) {
        PostmanReader reader = new PostmanReader();
        reader.result.kind = "Postman collection";
        String name = Names.fit(root.path("info").path("name").asString(""), "Postman");
        reader.items(root.path("item"), name, "", reader.auth(root.path("auth"), RequestAuth.NONE), root, true);
        if (reader.scripts > 0) {
            reader.result.warn(reader.scripts + (reader.scripts == 1 ? " script was" : " scripts were")
                    + " left out. Reqo runs no scripts: use Extract and Check steps in a workflow instead.");
        }
        List<VariableDto> variables = variables(root.path("variable"));
        if (!variables.isEmpty()) {
            reader.result.environments.add(new Imported.Environment(name, variables));
        }
        return reader.result;
    }

    static Imported readEnvironment(JsonNode root) {
        Imported result = new Imported();
        result.kind = "Postman environment";
        result.environments.add(new Imported.Environment(Names.fit(root.path("name").asString(""), "Postman"),
                variables(root.path("values"))));
        return result;
    }

    private static List<VariableDto> variables(JsonNode list) {
        List<VariableDto> variables = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (JsonNode variable : list) {
            String name = variable.path("key").asString("").strip();
            if (!name.matches(com.reqo.common.variables.VariableInterpolator.NAME_PATTERN) || name.length() > 120 || !seen.add(name)
                    || !variable.path("enabled").asBoolean(true) || variable.path("disabled").asBoolean(false)) {
                continue;
            }
            boolean secret = "secret".equals(variable.path("type").asString(""));
            JsonNode value = variable.path("value");
            variables.add(new VariableDto(name, value.isString() ? value.asString() : value.isMissingNode() || value.isNull()
                    ? "" : value.toString(), secret));
        }
        return variables;
    }

    private void items(JsonNode items, String collection, String prefix, RequestAuth inherited, JsonNode owner,
            boolean top) {
        scripts += countScripts(owner);
        for (JsonNode item : items) {
            if (result.requestCount() >= MAX_REQUESTS) {
                result.warn("Only the first " + MAX_REQUESTS + " requests were imported.");
                return;
            }
            String name = item.path("name").asString("").strip();
            RequestAuth auth = auth(item.path("auth"), inherited);
            if (item.has("item")) {
                // A folder. Top-level ones become collections.
                if (top) {
                    items(item.path("item"), Names.fit(name, "Folder"), "", auth, item, false);
                } else {
                    items(item.path("item"), collection, prefix + name + " / ", auth, item, false);
                }
            } else if (item.has("request")) {
                scripts += countScripts(item);
                result.add(collection, request(prefix + (name.isEmpty() ? "Request" : name), item.path("request"), auth));
            }
        }
    }

    private static int countScripts(JsonNode owner) {
        int count = 0;
        for (JsonNode event : owner.path("event")) {
            JsonNode exec = event.path("script").path("exec");
            String text = exec.isArray() ? String.join("", exec.valueStream().map(line -> line.asString("")).toList())
                    : exec.asString("");
            if (!text.isBlank()) {
                count++;
            }
        }
        return count;
    }

    private Imported.Request request(String name, JsonNode request, RequestAuth inherited) {
        if (request.isString()) {
            return new Imported.Request(Names.fit(name, "Request"), new RequestDefinition(RequestMethod.GET,
                    request.asString(), List.of(), List.of(), inherited, RequestBodySpec.NONE, List.of(), RequestOptions.DEFAULT));
        }
        RequestMethod method;
        try {
            method = RequestMethod.valueOf(request.path("method").asString("GET").toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            result.warn("“" + name + "” uses the method " + request.path("method").asString() + ", so it was imported as GET.");
            method = RequestMethod.GET;
        }
        JsonNode urlNode = request.path("url");
        String raw = urlNode.isString() ? urlNode.asString() : urlNode.path("raw").asString("");
        List<KeyValue> params = new ArrayList<>();
        int question = raw.indexOf('?');
        String url = question < 0 ? raw : raw.substring(0, question);
        if (urlNode.path("query").isArray()) {
            for (JsonNode query : urlNode.path("query")) {
                params.add(new KeyValue(query.path("key").asString(""), query.path("value").asString(""),
                        !query.path("disabled").asBoolean(false)));
            }
        } else if (question >= 0) {
            for (String pair : raw.substring(question + 1).split("&")) {
                if (!pair.isEmpty()) {
                    int equals = pair.indexOf('=');
                    params.add(new KeyValue(equals < 0 ? pair : pair.substring(0, equals),
                            equals < 0 ? "" : pair.substring(equals + 1), true));
                }
            }
        }
        // Path variables such as :id become {{id}}, with their values in the environment's place: kept as written.
        for (JsonNode variable : urlNode.path("variable")) {
            String key = variable.path("key").asString("");
            if (!key.isEmpty()) {
                String value = variable.path("value").asString("");
                url = url.replaceAll("(?<=/):" + java.util.regex.Pattern.quote(key) + "(?=/|$)",
                        java.util.regex.Matcher.quoteReplacement(value.isEmpty() ? "{{" + key + "}}" : value));
            }
        }
        url = url.replaceAll("(?<=/):([A-Za-z][A-Za-z0-9_]*)(?=/|$)", "{{$1}}");

        List<KeyValue> headers = new ArrayList<>();
        JsonNode headerNode = request.path("header");
        if (headerNode.isArray()) {
            for (JsonNode header : headerNode) {
                headers.add(new KeyValue(header.path("key").asString(""), header.path("value").asString(""),
                        !header.path("disabled").asBoolean(false)));
            }
        } else if (headerNode.isString()) {
            for (String line : headerNode.asString().split("\\r?\\n")) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    headers.add(new KeyValue(line.substring(0, colon).strip(), line.substring(colon + 1).strip(), true));
                }
            }
        }
        return new Imported.Request(Names.fit(name, "Request"), new RequestDefinition(method, url, params, headers,
                auth(request.path("auth"), inherited), body(name, request.path("body")), List.of(), RequestOptions.DEFAULT));
    }

    private RequestBodySpec body(String name, JsonNode body) {
        if (body.path("disabled").asBoolean(false)) {
            return RequestBodySpec.NONE;
        }
        return switch (body.path("mode").asString("")) {
            case "raw" -> {
                String language = body.path("options").path("raw").path("language").asString("");
                String text = body.path("raw").asString("");
                boolean isJson = "json".equals(language) || language.isEmpty() && text.strip().matches("(?s)^[\\[{].*[]}]$");
                yield new RequestBodySpec(isJson ? RequestBodySpec.Type.JSON : RequestBodySpec.Type.TEXT, text, List.of(), "");
            }
            case "urlencoded" -> new RequestBodySpec(RequestBodySpec.Type.FORM_URLENCODED, "", fields(body.path("urlencoded")), "");
            case "formdata" -> {
                List<KeyValue> fields = fields(body.path("formdata"));
                if (fields.stream().anyMatch(KeyValue::file)) {
                    result.warn("Choose the files of “" + name + "” and the other uploads again. Reqo sends only files"
                            + " picked in its dialog.");
                }
                yield new RequestBodySpec(RequestBodySpec.Type.MULTIPART, "", fields, "");
            }
            case "graphql" -> new RequestBodySpec(RequestBodySpec.Type.GRAPHQL,
                    body.path("graphql").path("query").asString(""), List.of(),
                    body.path("graphql").path("variables").asString(""));
            case "file" -> {
                result.warn("“" + name + "” sends a file as its whole body, which Reqo does not support yet. Its body was left out.");
                yield RequestBodySpec.NONE;
            }
            default -> RequestBodySpec.NONE;
        };
    }

    private static List<KeyValue> fields(JsonNode list) {
        List<KeyValue> fields = new ArrayList<>();
        for (JsonNode field : list) {
            boolean file = "file".equals(field.path("type").asString(""));
            fields.add(new KeyValue(field.path("key").asString(""), file ? "" : field.path("value").asString(""),
                    !field.path("disabled").asBoolean(false), file));
        }
        return fields;
    }

    /** Postman keeps each credential as [{"key": "token", "value": "..."}]. */
    private RequestAuth auth(JsonNode auth, RequestAuth inherited) {
        if (auth.isMissingNode() || auth.isNull()) {
            return inherited;
        }
        String type = auth.path("type").asString("");
        JsonNode values = auth.path(type);
        java.util.function.Function<String, String> value = key -> {
            if (values.isObject()) {
                return values.path(key).asString(""); // v2.0
            }
            for (JsonNode entry : values) {
                if (key.equals(entry.path("key").asString(""))) {
                    JsonNode found = entry.path("value");
                    return found.isString() ? found.asString() : found.isMissingNode() ? "" : found.toString();
                }
            }
            return "";
        };
        return switch (type) {
            case "noauth" -> RequestAuth.NONE;
            case "inherit" -> inherited;
            case "bearer" -> new RequestAuth(RequestAuth.Type.BEARER, value.apply("token"), "", "", "", "", null, null);
            case "basic" -> new RequestAuth(RequestAuth.Type.BASIC, "", value.apply("username"), value.apply("password"),
                    "", "", null, null);
            case "apikey" -> new RequestAuth(RequestAuth.Type.API_KEY, "", "", "", value.apply("key"), value.apply("value"),
                    "query".equals(value.apply("in")) ? RequestAuth.KeyIn.QUERY : RequestAuth.KeyIn.HEADER, null);
            case "oauth2" -> {
                String grant = value.apply("grant_type");
                if (!grant.equals("client_credentials") && !grant.equals("password_credentials")) {
                    result.warn("OAuth 2.0 that needs a browser sign-in was left out. Reqo supports client credentials"
                            + " and passwords.");
                    yield RequestAuth.NONE;
                }
                boolean password = grant.equals("password_credentials");
                yield new RequestAuth(RequestAuth.Type.OAUTH2, "", password ? value.apply("username") : "",
                        password ? value.apply("password") : "", "", "", null, new RequestAuth.OAuth2(
                                password ? RequestAuth.OAuth2.Grant.PASSWORD : RequestAuth.OAuth2.Grant.CLIENT_CREDENTIALS,
                                value.apply("accessTokenUrl"), value.apply("clientId"), value.apply("clientSecret"),
                                value.apply("scope"), "body".equals(value.apply("client_authentication"))
                                        ? RequestAuth.OAuth2.ClientIn.BODY : RequestAuth.OAuth2.ClientIn.HEADER));
            }
            default -> {
                result.warn("Postman " + type + " sign-ins were left out.");
                yield inherited;
            }
        };
    }
}
