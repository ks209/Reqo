package com.reqo.transfer;

import com.reqo.request.KeyValue;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestBodySpec;
import com.reqo.request.RequestDefinition;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Takes credentials and file paths out of what leaves Reqo or comes into it. */
final class Secrets {

    /** Headers whose values are credentials. */
    private static final Set<String> SECRET_HEADERS = Set.of("authorization", "proxy-authorization", "cookie",
            "x-api-key", "api-key", "x-auth-token");

    private Secrets() {}

    /** Without passwords, tokens, keys and the values of credential headers, unless they are {{variables}}. */
    static RequestDefinition withoutSecrets(RequestDefinition definition) {
        RequestAuth auth = definition.auth().mapCredentials(Secrets::keepVariable);
        List<KeyValue> headers = definition.headers().stream()
                .map(header -> SECRET_HEADERS.contains(header.name().strip().toLowerCase(Locale.ROOT))
                        ? new KeyValue(header.name(), keepVariable(header.value()), header.enabled(), header.file())
                        : header)
                .toList();
        return new RequestDefinition(definition.method(), definition.url(), definition.params(), headers, auth,
                withoutFiles(definition.body()), definition.checks(), definition.options());
    }

    /**
     * Without the paths of files to upload, which Reqo sends only once the user picks them in its own dialog. Rows
     * stay, so the user sees which files to choose.
     */
    static RequestDefinition withoutFiles(RequestDefinition definition) {
        return new RequestDefinition(definition.method(), definition.url(), definition.params(), definition.headers(),
                definition.auth(), withoutFiles(definition.body()), definition.checks(), definition.options());
    }

    private static RequestBodySpec withoutFiles(RequestBodySpec body) {
        if (body.fields().stream().noneMatch(KeyValue::file)) {
            return body;
        }
        return new RequestBodySpec(body.type(), body.text(), body.fields().stream()
                .map(field -> field.file() ? new KeyValue(field.name(), "", field.enabled(), true) : field).toList(),
                body.variables());
    }

    /** A value made only of a {{variable}} is kept, since it holds no secret itself. */
    static String keepVariable(String value) {
        return value != null && value.strip().matches("\\{\\{\\s*[^{}]+\\s*}}") ? value.strip() : "";
    }
}
