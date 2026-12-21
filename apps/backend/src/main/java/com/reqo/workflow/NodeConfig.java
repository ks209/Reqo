package com.reqo.workflow;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.reqo.check.Check;
import com.reqo.check.Operator;
import com.reqo.check.Source;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import java.util.List;

/**
 * The settings of a step, one record for each kind. Text may contain {@code {{variables}}}.
 * Unfinished settings are allowed, so that work in progress can be saved. {@link WorkflowChecker} reports them.
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
    @JsonSubTypes.Type(value = NodeConfig.HttpRequest.class, name = "HTTP_REQUEST"),
    @JsonSubTypes.Type(value = NodeConfig.ExtractVariable.class, name = "EXTRACT_VARIABLE"),
    @JsonSubTypes.Type(value = NodeConfig.Assertion.class, name = "ASSERTION"),
    @JsonSubTypes.Type(value = NodeConfig.Condition.class, name = "CONDITION"),
    @JsonSubTypes.Type(value = NodeConfig.Delay.class, name = "DELAY"),
    @JsonSubTypes.Type(value = NodeConfig.Transform.class, name = "TRANSFORM"),
    @JsonSubTypes.Type(value = NodeConfig.MockRequest.class, name = "MOCK_REQUEST"),
})
public sealed interface NodeConfig {

    /** Sends a saved request of the project. */
    record HttpRequest(String requestId) implements NodeConfig {
        public HttpRequest {
            requestId = text(requestId);
        }
    }

    /** Stores parts of a response as variables. */
    record ExtractVariable(String from, List<Extraction> variables) implements ReadsResponse {
        public ExtractVariable {
            from = text(from);
            variables = list(variables);
        }
    }

    /** Fails the workflow unless every check on a response holds. */
    record Assertion(String from, List<Check> checks) implements ReadsResponse {
        public Assertion {
            from = text(from);
            checks = list(checks);
        }
    }

    /** Continues on its TRUE or its FALSE branch. */
    record Condition(String left, Operator operator, String right) implements NodeConfig {
        public Condition {
            left = text(left);
            operator = operator == null ? Operator.EQUALS : operator;
            right = text(right);
        }
    }

    record Delay(int milliseconds) implements NodeConfig {}

    /** Sets variables from text. */
    record Transform(List<Assignment> variables) implements NodeConfig {
        public Transform {
            variables = list(variables);
        }
    }

    /** Gives a fixed response without using the network. */
    record MockRequest(int status, String body, int milliseconds) implements NodeConfig {
        public MockRequest {
            body = text(body);
        }
    }

    /** A step that reads the response of an earlier one: the step {@code from}, or the latest if that is empty. */
    sealed interface ReadsResponse extends NodeConfig {
        String from();
    }

    /** @param path a JSONPath for BODY, a header name for HEADER, and unused otherwise */
    record Extraction(String name, Source source, String path) {
        public Extraction {
            name = text(name);
            source = source == null ? Source.BODY : source;
            path = text(path);
        }
    }

    record Assignment(String name, String value) {
        public Assignment {
            name = text(name);
            value = text(value);
        }
    }

    private static String text(String value) {
        return value == null ? "" : value;
    }

    private static <T> List<T> list(List<T> values) {
        return values == null ? List.of() : List.copyOf(values);
    }
}
