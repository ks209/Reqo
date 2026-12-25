package com.reqo.request;

import java.util.List;

/**
 * Holds the text, the form fields and the GraphQL variables, so switching type keeps what was typed for the others.
 *
 * @param text      the body for JSON and TEXT, or the query for GRAPHQL
 * @param variables the variables of a GraphQL query, as JSON, or empty
 */
public record RequestBodySpec(Type type, String text, List<KeyValue> fields, String variables) {

    public enum Type { NONE, JSON, TEXT, FORM_URLENCODED, MULTIPART, GRAPHQL }

    public static final RequestBodySpec NONE = new RequestBodySpec(Type.NONE, "", List.of(), "");

    public RequestBodySpec {
        type = type == null ? Type.NONE : type;
        text = text == null ? "" : text;
        fields = fields == null ? List.of() : List.copyOf(fields);
        variables = variables == null ? "" : variables;
    }
}
