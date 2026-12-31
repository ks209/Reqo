package com.reqo.check;

import com.jayway.jsonpath.InvalidPathException;
import com.jayway.jsonpath.JsonPath;
import com.jayway.jsonpath.JsonPathException;
import com.jayway.jsonpath.PathNotFoundException;
import com.reqo.request.send.SendResult;
import com.reqo.request.send.SendResult.Response;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Reads parts of a response and compares them, for the checks of a request and of a workflow. */
public final class ResponseChecks {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final List<String> TYPES = List.of("string", "number", "integer", "boolean", "object", "array", "null");

    private ResponseChecks() {}

    /** Runs every check. {@code interpolate} replaces variables in the expected values. */
    public static List<CheckResult> evaluate(Response response, List<Check> checks, UnaryOperator<String> interpolate) {
        List<CheckResult> results = new ArrayList<>();
        for (Check check : checks) {
            String problem = problem(check.source(), check.path());
            String expected = interpolate.apply(check.expected());
            boolean shown = check.operator() != Operator.EXISTS && check.operator() != Operator.NOT_EXISTS
                    && check.operator() != Operator.MATCHES_SCHEMA;
            String description = where(check.source(), check.path()) + " " + words(check.operator())
                    + (shown ? " " + expected : "");
            if (problem == null) {
                problem = expectedProblem(check.operator(), expected);
            }
            if (problem != null) {
                results.add(new CheckResult(description + " (" + problem + ")", false, null));
                continue;
            }
            String actual = read(response, check.source(), check.path());
            if (typed(check.operator())) {
                JsonNode value = readNode(response, check.source(), check.path());
                String schemaProblem = check.operator() == Operator.MATCHES_SCHEMA && value != null
                        ? JsonSchemaCheck.problem(value, JSON.readTree(expected)) : null;
                boolean passed = check.operator() == Operator.MATCHES_SCHEMA ? value != null && schemaProblem == null
                        : compareNode(value, check.operator(), expected);
                results.add(new CheckResult(description, passed,
                        schemaProblem != null ? schemaProblem : check.operator() == Operator.IS_TYPE && value != null
                                ? typeOf(value) : lengthShown(check.operator(), value, actual)));
                continue;
            }
            results.add(new CheckResult(description, compare(actual, check.operator(), expected), actual));
        }
        return List.copyOf(results);
    }

    /** Gives null when nothing is found. */
    public static String read(Response response, Source source, String path) {
        return switch (source) {
            case STATUS -> String.valueOf(response.status());
            case TIME -> String.valueOf(response.durationMs());
            case HEADER -> response.headers().stream().filter(header -> header.name().equalsIgnoreCase(path))
                    .map(SendResult.Header::value).findFirst().orElse(null);
            case BODY -> {
                String body = response.body();
                if (body == null) {
                    yield null;
                }
                if (path.isBlank()) {
                    yield body;
                }
                try {
                    Object value = JsonPath.read(body, path);
                    yield value instanceof String text ? text
                            : value instanceof Map<?, ?> || value instanceof List<?> ? JSON.writeValueAsString(value)
                            : String.valueOf(value);
                } catch (JsonPathException | IllegalArgumentException e) {
                    // Nothing is there, or the body is empty, cut short or not JSON.
                    yield null;
                }
            }
        };
    }

    /** The found value as JSON: a string for a header, or for a body that is not JSON. Null when nothing is found. */
    static JsonNode readNode(Response response, Source source, String path) {
        return switch (source) {
            case STATUS -> JSON.getNodeFactory().numberNode(response.status());
            case TIME -> JSON.getNodeFactory().numberNode(response.durationMs());
            case HEADER -> {
                String value = read(response, source, path);
                yield value == null ? null : JSON.getNodeFactory().stringNode(value);
            }
            case BODY -> {
                String body = response.body();
                if (body == null) {
                    yield null;
                }
                try {
                    yield path.isBlank() ? JSON.readTree(body) : JSON.valueToTree(JsonPath.read(body, path));
                } catch (PathNotFoundException e) {
                    yield null;
                } catch (InvalidPathException e) {
                    yield path.isBlank() ? JSON.getNodeFactory().stringNode(body) : null;
                } catch (JacksonException e) {
                    yield JSON.getNodeFactory().stringNode(body);
                }
            }
        };
    }

    /** What is wrong with the expected value, or null when nothing is. */
    public static String expectedProblem(Operator operator, String expected) {
        return switch (operator) {
            case MATCHES -> {
                try {
                    Pattern.compile(expected);
                    yield null;
                } catch (PatternSyntaxException e) {
                    yield "“" + expected + "” is not a valid regular expression";
                }
            }
            case IS_TYPE -> TYPES.contains(expected.strip()) ? null : "Use one of " + String.join(", ", TYPES);
            case LENGTH_EQUALS, LENGTH_GREATER_THAN, LENGTH_LESS_THAN ->
                    number(expected) == null ? "Enter a number" : null;
            case MATCHES_SCHEMA -> {
                try {
                    JsonNode schema = JSON.readTree(expected);
                    yield schema.isObject() || schema.isBoolean() ? null : "Write the schema as a JSON object";
                } catch (JacksonException e) {
                    yield "The schema is not valid JSON";
                }
            }
            default -> null;
        };
    }

    /** The JSON type: string, number, boolean, object, array or null. */
    static String typeOf(JsonNode value) {
        if (value.isString()) {
            return "string";
        }
        if (value.isNumber()) {
            return "number";
        }
        if (value.isBoolean()) {
            return "boolean";
        }
        if (value.isObject()) {
            return "object";
        }
        return value.isArray() ? "array" : "null";
    }

    /**
     * Text a regular expression may search for at most a second, so a pattern that backtracks without end cannot
     * hang a run.
     */
    static CharSequence limited(CharSequence text) {
        long deadline = System.nanoTime() + 1_000_000_000L;
        return new CharSequence() {
            @Override
            public int length() {
                return text.length();
            }

            @Override
            public char charAt(int index) {
                if (System.nanoTime() > deadline) {
                    throw new PatternTimeout();
                }
                return text.charAt(index);
            }

            @Override
            public CharSequence subSequence(int start, int end) {
                return text.subSequence(start, end);
            }

            @Override
            public String toString() {
                return text.toString();
            }
        };
    }

    static final class PatternTimeout extends RuntimeException {
        PatternTimeout() {
            super("The regular expression took too long.", null, false, false);
        }
    }

    private static boolean typed(Operator operator) {
        return switch (operator) {
            case IS_TYPE, LENGTH_EQUALS, LENGTH_GREATER_THAN, LENGTH_LESS_THAN, MATCHES_SCHEMA -> true;
            default -> false;
        };
    }

    private static boolean compareNode(JsonNode value, Operator operator, String expected) {
        if (value == null) {
            return false;
        }
        if (operator == Operator.IS_TYPE) {
            String type = expected.strip();
            return typeOf(value).equals(type) || type.equals("integer") && value.isNumber()
                    && value.decimalValue().stripTrailingZeros().scale() <= 0;
        }
        Integer length = length(value);
        BigDecimal limit = number(expected);
        if (length == null || limit == null) {
            return false;
        }
        int order = BigDecimal.valueOf(length).compareTo(limit);
        return switch (operator) {
            case LENGTH_EQUALS -> order == 0;
            case LENGTH_GREATER_THAN -> order > 0;
            case LENGTH_LESS_THAN -> order < 0;
            default -> false;
        };
    }

    /** Characters of a string, items of an array, fields of an object; null for anything else. */
    private static Integer length(JsonNode value) {
        if (value.isString()) {
            String text = value.asString();
            return text.codePointCount(0, text.length());
        }
        return value.isArray() || value.isObject() ? value.size() : null;
    }

    private static String lengthShown(Operator operator, JsonNode value, String actual) {
        if (operator == Operator.MATCHES_SCHEMA) {
            return value == null ? null : "fits";
        }
        Integer length = value == null ? null : length(value);
        return length == null ? actual : String.valueOf(length);
    }

    /**
     * Numbers are compared as numbers, everything else as text. Nothing found passes only "does not equal",
     * "does not contain" and "does not exist".
     */
    public static boolean compare(String actual, Operator operator, String expected) {
        if (operator == Operator.EXISTS || operator == Operator.NOT_EXISTS) {
            return (actual != null) == (operator == Operator.EXISTS);
        }
        if (actual == null) {
            return operator == Operator.NOT_EQUALS || operator == Operator.NOT_CONTAINS;
        }
        if (typed(operator)) {
            JsonNode value;
            try {
                value = JSON.readTree(actual);
            } catch (JacksonException e) {
                value = JSON.getNodeFactory().stringNode(actual);
            }
            if (operator == Operator.MATCHES_SCHEMA) {
                try {
                    return JsonSchemaCheck.problem(value, JSON.readTree(expected)) == null;
                } catch (JacksonException e) {
                    return false;
                }
            }
            return compareNode(value, operator, expected);
        }
        BigDecimal left = number(actual);
        BigDecimal right = number(expected);
        boolean numbers = left != null && right != null;
        return switch (operator) {
            case EQUALS -> numbers ? left.compareTo(right) == 0 : actual.equals(expected);
            case NOT_EQUALS -> numbers ? left.compareTo(right) != 0 : !actual.equals(expected);
            case CONTAINS -> actual.contains(expected);
            case NOT_CONTAINS -> !actual.contains(expected);
            case GREATER_THAN -> numbers && left.compareTo(right) > 0;
            case LESS_THAN -> numbers && left.compareTo(right) < 0;
            case MATCHES -> matches(actual, expected);
            default -> false;
        };
    }

    private static boolean matches(String actual, String expected) {
        try {
            return Pattern.compile(expected).matcher(limited(actual)).find();
        } catch (PatternSyntaxException | PatternTimeout e) {
            return false;
        } catch (StackOverflowError e) {
            // A pattern that recurses once for every character of a long text.
            return false;
        }
    }

    /** What is wrong with where a check or an extraction reads, or null when nothing is. */
    public static String problem(Source source, String path) {
        if (source == Source.HEADER) {
            return path.isBlank() ? "Enter a header name." : null;
        }
        if (source != Source.BODY || path.isBlank()) {
            return null; // An empty path means the whole body.
        }
        if (!path.startsWith("$")) {
            return "Start the path with $, as in $.id.";
        }
        try {
            JsonPath.compile(path);
            return null;
        } catch (InvalidPathException e) {
            return "“" + path + "” is not a valid path. Use one like $.data.id.";
        }
    }

    public static String where(Source source, String path) {
        return switch (source) {
            case STATUS -> "Status";
            case TIME -> "Time";
            case HEADER -> "Header " + path;
            case BODY -> path.isBlank() ? "Body" : path;
        };
    }

    public static String words(Operator operator) {
        return switch (operator) {
            case EQUALS -> "equals";
            case NOT_EQUALS -> "does not equal";
            case CONTAINS -> "contains";
            case NOT_CONTAINS -> "does not contain";
            case GREATER_THAN -> "is greater than";
            case LESS_THAN -> "is less than";
            case EXISTS -> "exists";
            case NOT_EXISTS -> "does not exist";
            case MATCHES -> "matches";
            case IS_TYPE -> "is of type";
            case LENGTH_EQUALS -> "has a length of";
            case LENGTH_GREATER_THAN -> "is longer than";
            case LENGTH_LESS_THAN -> "is shorter than";
            case MATCHES_SCHEMA -> "matches the schema";
        };
    }

    private static BigDecimal number(String text) {
        if (text == null || text.isBlank()) {
            return null;
        }
        try {
            return new BigDecimal(text.strip());
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
