package com.reqo.request.send;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import com.reqo.common.variables.VariableInterpolator;
import com.reqo.request.KeyValue;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestBodySpec;
import com.reqo.request.RequestDefinition;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

/** Builds the HTTP request for a definition, replacing variables in the parts that will be sent. */
class RequestAssembler {

    private static final String CONTENT_TYPE = "Content-Type";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    /** All the files of one request together, read into memory to send. */
    static final long MAX_FILE_BYTES = 50L * 1024 * 1024;

    private final VariableInterpolator variables;
    private String secretHeader;

    RequestAssembler(VariableInterpolator variables) {
        this.variables = variables;
    }

    HttpRequest assemble(RequestDefinition definition) {
        RequestAuth auth = definition.auth();
        String url = variables.apply(definition.url());
        List<KeyValue> params = new ArrayList<>(resolve(definition.params()));
        List<KeyValue> headers = new ArrayList<>(resolve(definition.headers()));
        applyAuth(auth, params, headers);
        Body body = body(definition.body());

        if (!variables.missing().isEmpty()) {
            throw new SendException("UNKNOWN_VARIABLES", "These variables are not defined in the selected environment: "
                    + String.join(", ", variables.missing()) + ".");
        }

        HttpRequest.Builder builder = HttpRequest.newBuilder(UrlBuilder.build(url, params));
        headers.forEach(header -> addHeader(builder, header.name().strip(), header.value()));
        boolean hasContentType = headers.stream().anyMatch(h -> h.name().strip().equalsIgnoreCase(CONTENT_TYPE));
        if (body.contentType() != null && (!hasContentType || body.replacesContentType())) {
            builder.setHeader(CONTENT_TYPE, body.contentType());
        }
        return builder.method(definition.method().name(),
                body.bytes() == null ? BodyPublishers.noBody() : BodyPublishers.ofByteArray(body.bytes())).build();
    }

    private void applyAuth(RequestAuth auth, List<KeyValue> params, List<KeyValue> headers) {
        switch (auth.type()) {
            case NONE -> {}
            // The send service swaps it for the bearer token it got.
            case OAUTH2 -> throw new IllegalStateException("An OAuth 2.0 token was not fetched first.");
            case BEARER -> replaceHeader(headers, "Authorization", "Bearer " + credential(auth.token(), "token"));
            case BASIC -> {
                String pair = variables.apply(auth.username()) + ":" + credential(auth.password(), "password");
                replaceHeader(headers, "Authorization",
                        "Basic " + Base64.getEncoder().encodeToString(pair.getBytes(StandardCharsets.UTF_8)));
            }
            case API_KEY -> {
                String name = variables.apply(auth.keyName()).strip();
                if (name.isEmpty()) {
                    throw new SendException("INVALID_AUTH", "Enter the name of the API key.");
                }
                String value = credential(auth.keyValue(), "API key");
                if (auth.keyIn() == RequestAuth.KeyIn.QUERY) {
                    params.add(new KeyValue(name, value, true));
                } else {
                    replaceHeader(headers, name, value);
                    secretHeader = name;
                }
            }
        }
    }

    /** The header that carries an API key, after {@link #assemble}, or null when there is none. */
    String secretHeader() {
        return secretHeader;
    }

    private String credential(String value, String label) {
        if (value == null) {
            throw new SendException("SECRET_UNREADABLE", "The saved " + label + " cannot be read. Enter it again.");
        }
        return variables.apply(value);
    }

    private static void replaceHeader(List<KeyValue> headers, String name, String value) {
        headers.removeIf(header -> header.name().strip().equalsIgnoreCase(name));
        headers.add(new KeyValue(name, value, true));
    }

    private static void addHeader(HttpRequest.Builder builder, String name, String value) {
        try {
            builder.header(name, value);
        } catch (IllegalArgumentException e) {
            // The HTTP client manages headers such as Host and Content-Length, and rejects illegal characters.
            throw new SendException("INVALID_HEADER",
                    "The header " + name + " cannot be sent. It is either set automatically or contains characters "
                            + "that headers do not allow.");
        }
    }

    private List<KeyValue> resolve(List<KeyValue> rows) {
        return rows.stream().filter(KeyValue::active)
                .map(row -> new KeyValue(variables.apply(row.name()), variables.apply(row.value()), true, row.file()))
                .toList();
    }

    /** @param replacesContentType whether the content type must win over a header typed by the user */
    private record Body(byte[] bytes, String contentType, boolean replacesContentType) {}

    private Body body(RequestBodySpec spec) {
        return switch (spec.type()) {
            case NONE -> new Body(null, null, false);
            case JSON -> text(variables.apply(spec.text()), "application/json");
            case TEXT -> text(variables.apply(spec.text()), "text/plain; charset=utf-8");
            case FORM_URLENCODED -> text(
                    resolve(spec.fields()).stream()
                            .map(field -> UrlBuilder.encode(field.name()) + "=" + UrlBuilder.encode(field.value()))
                            .collect(Collectors.joining("&")),
                    "application/x-www-form-urlencoded");
            case MULTIPART -> multipart(resolve(spec.fields()));
            case GRAPHQL -> graphql(variables.apply(spec.text()), variables.apply(spec.variables()));
        };
    }

    /** A GraphQL query goes as JSON: {"query": ..., "variables": {...}}. */
    private static Body graphql(String query, String variablesJson) {
        ObjectNode payload = JSON.createObjectNode();
        payload.put("query", query);
        if (!variablesJson.isBlank()) {
            JsonNode parsed;
            try {
                parsed = JSON.readTree(variablesJson);
            } catch (JacksonException e) {
                throw new SendException("INVALID_BODY", "The GraphQL variables are not valid JSON.");
            }
            if (!parsed.isObject()) {
                throw new SendException("INVALID_BODY", "Write the GraphQL variables as a JSON object, such as {\"id\": 1}.");
            }
            payload.set("variables", parsed);
        }
        return text(JSON.writeValueAsString(payload), "application/json");
    }

    private static Body text(String text, String contentType) {
        return new Body(text.getBytes(StandardCharsets.UTF_8), contentType, false);
    }

    private static Body multipart(List<KeyValue> fields) {
        String boundary = "reqo-" + UUID.randomUUID();
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        long total = 0;
        for (KeyValue field : fields) {
            StringBuilder head = new StringBuilder("--").append(boundary)
                    .append("\r\nContent-Disposition: form-data; name=\"").append(quoted(field.name())).append('"');
            byte[] content;
            if (field.file()) {
                Path path = Path.of(field.value());
                content = readFile(path, MAX_FILE_BYTES - total);
                total += content.length;
                head.append("; filename=\"").append(quoted(path.getFileName().toString())).append("\"\r\nContent-Type: ")
                        .append(contentType(path));
            } else {
                content = field.value().getBytes(StandardCharsets.UTF_8);
            }
            body.writeBytes(head.append("\r\n\r\n").toString().getBytes(StandardCharsets.UTF_8));
            body.writeBytes(content);
            body.writeBytes("\r\n".getBytes(StandardCharsets.UTF_8));
        }
        body.writeBytes(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        // Only this value carries the boundary, so a typed Content-Type would make the body unreadable.
        return new Body(body.toByteArray(), "multipart/form-data; boundary=" + boundary, true);
    }

    private static String quoted(String text) {
        return text.replace("\"", "%22").replace("\r", "%0D").replace("\n", "%0A");
    }

    private static byte[] readFile(Path path, long room) {
        try {
            if (!Files.isRegularFile(path)) {
                throw new SendException("FILE_NOT_FOUND", "The file " + path + " is not there any more. Choose it again.");
            }
            if (Files.size(path) > room) {
                throw new SendException("FILE_TOO_LARGE",
                        "The files of a request can be " + MAX_FILE_BYTES / (1024 * 1024) + " MB at most.");
            }
            return Files.readAllBytes(path);
        } catch (IOException e) {
            throw new SendException("FILE_NOT_READ", "The file " + path + " could not be read.");
        }
    }

    private static String contentType(Path path) {
        try {
            String probed = Files.probeContentType(path);
            if (probed != null) {
                return probed;
            }
        } catch (IOException ignored) {
            // Falls back to the generic type.
        }
        return "application/octet-stream";
    }
}
