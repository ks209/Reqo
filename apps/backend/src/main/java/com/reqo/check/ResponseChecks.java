package com.reqo.check;

import com.jayway.jsonpath.InvalidPathException;
import com.jayway.jsonpath.JsonPath;
import com.jayway.jsonpath.PathNotFoundException;
import com.reqo.request.send.SendResult;
import com.reqo.request.send.SendResult.Response;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;
import tools.jackson.databind.json.JsonMapper;

/** Reads parts of a response and compares them, for the checks of a request and of a workflow. */
public final class ResponseChecks {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private ResponseChecks() {}

    /** Runs every check. {@code interpolate} replaces variables in the expected values. */
    public static List<CheckResult> evaluate(Response response, List<Check> checks, UnaryOperator<String> interpolate) {
        List<CheckResult> results = new ArrayList<>();
        for (Check check : checks) {
            String problem = problem(check.source(), check.path());
            String expected = interpolate.apply(check.expected());
            String description = where(check.source(), check.path()) + " " + words(check.operator())
                    + (check.operator() == Operator.EXISTS ? "" : " " + expected);
            if (problem != null) {
                results.add(new CheckResult(description + " (" + problem + ")", false, null));
                continue;
            }
            String actual = read(response, check.source(), check.path());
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
                } catch (PathNotFoundException e) {
                    yield null;
                } catch (InvalidPathException e) {
                    // Also when the body is not JSON.
                    yield null;
                }
            }
        };
    }

    /** Numbers are compared as numbers, everything else as text. Nothing found only passes "does not equal". */
    public static boolean compare(String actual, Operator operator, String expected) {
        if (operator == Operator.EXISTS) {
            return actual != null;
        }
        if (actual == null) {
            return operator == Operator.NOT_EQUALS;
        }
        BigDecimal left = number(actual);
        BigDecimal right = number(expected);
        boolean numbers = left != null && right != null;
        return switch (operator) {
            case EQUALS -> numbers ? left.compareTo(right) == 0 : actual.equals(expected);
            case NOT_EQUALS -> numbers ? left.compareTo(right) != 0 : !actual.equals(expected);
            case CONTAINS -> actual.contains(expected);
            case GREATER_THAN -> numbers && left.compareTo(right) > 0;
            case LESS_THAN -> numbers && left.compareTo(right) < 0;
            case EXISTS -> true;
        };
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
            case GREATER_THAN -> "is greater than";
            case LESS_THAN -> "is less than";
            case EXISTS -> "exists";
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
