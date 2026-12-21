package com.reqo.request.send;

import com.reqo.common.variables.VariableInterpolator;
import com.reqo.request.KeyValue;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestBodySpec;
import com.reqo.request.RequestDefinition;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

/** Builds the HTTP request for a definition, replacing variables in the parts that will be sent. */
class RequestAssembler {

    private static final String CONTENT_TYPE = "Content-Type";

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
                .map(row -> new KeyValue(variables.apply(row.name()), variables.apply(row.value()), true))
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
        };
    }

    private static Body text(String text, String contentType) {
        return new Body(text.getBytes(StandardCharsets.UTF_8), contentType, false);
    }

    private static Body multipart(List<KeyValue> fields) {
        String boundary = "reqo-" + UUID.randomUUID();
        StringBuilder text = new StringBuilder();
        for (KeyValue field : fields) {
            String name = field.name().replace("\"", "%22").replace("\r", "%0D").replace("\n", "%0A");
            text.append("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"").append(name)
                    .append("\"\r\n\r\n").append(field.value()).append("\r\n");
        }
        text.append("--").append(boundary).append("--\r\n");
        // Only this value carries the boundary, so a typed Content-Type would make the body unreadable.
        return new Body(text.toString().getBytes(StandardCharsets.UTF_8),
                "multipart/form-data; boundary=" + boundary, true);
    }
}
