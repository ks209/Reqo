package com.reqo.request;

import com.reqo.check.Check;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * Everything needed to send a request, with variables not yet replaced.
 *
 * @param checks run on every response, and shown beside it
 */
public record RequestDefinition(
        @NotNull(message = "Choose a method.") RequestMethod method,
        @Size(max = 8000, message = "Use 8000 characters or fewer.") String url,
        List<KeyValue> params,
        List<KeyValue> headers,
        RequestAuth auth,
        RequestBodySpec body,
        @Size(max = 50, message = "Use 50 checks or fewer.") List<Check> checks,
        @Valid RequestOptions options) {

    public RequestDefinition {
        url = url == null ? "" : url.strip();
        params = params == null ? List.of() : List.copyOf(params);
        headers = headers == null ? List.of() : List.copyOf(headers);
        auth = auth == null ? RequestAuth.NONE : auth;
        body = body == null ? RequestBodySpec.NONE : body;
        checks = checks == null ? List.of() : List.copyOf(checks);
        options = options == null ? RequestOptions.DEFAULT : options;
    }

    /** The same request with other credentials, such as encrypted ones to store. */
    public RequestDefinition withAuth(RequestAuth other) {
        return new RequestDefinition(method, url, params, headers, other, body, checks, options);
    }
}
