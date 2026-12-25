package com.reqo.execution;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The rows of a data-driven run: a JSON array of objects, or CSV whose first line names the columns. Each row's values
 * become variables of one iteration, over the environment's.
 */
final class RunData {

    static final int MAX_ROWS = 1000;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private RunData() {}

    /** Thrown with a message for the user when the data cannot be read. */
    static final class Invalid extends RuntimeException {
        Invalid(String message) {
            super(message);
        }
    }

    static List<Map<String, String>> parse(String text) {
        String trimmed = text.strip();
        if (trimmed.isEmpty()) {
            return List.of();
        }
        List<Map<String, String>> rows = trimmed.startsWith("[") ? json(trimmed) : csv(trimmed);
        if (rows.isEmpty()) {
            throw new Invalid("The data has no rows.");
        }
        if (rows.size() > MAX_ROWS) {
            throw new Invalid("Use " + MAX_ROWS + " rows or fewer. This data has " + rows.size() + ".");
        }
        return rows;
    }

    private static List<Map<String, String>> json(String text) {
        JsonNode root;
        try {
            root = JSON.readTree(text);
        } catch (JacksonException e) {
            throw new Invalid("The data is not valid JSON.");
        }
        List<Map<String, String>> rows = new ArrayList<>();
        for (JsonNode item : root) {
            if (!item.isObject()) {
                throw new Invalid("Write the JSON data as a list of objects, such as [{\"email\": \"a@x.test\"}].");
            }
            Map<String, String> row = new LinkedHashMap<>();
            for (Map.Entry<String, JsonNode> field : item.properties()) {
                JsonNode value = field.getValue();
                row.put(field.getKey(), value.isString() ? value.asString() : value.isNull() ? "" : value.toString());
            }
            rows.add(row);
        }
        return rows;
    }

    /** RFC 4180: commas, and double quotes around values with commas, quotes or line breaks. */
    private static List<Map<String, String>> csv(String text) {
        List<List<String>> lines = new ArrayList<>();
        List<String> line = new ArrayList<>();
        StringBuilder value = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (quoted) {
                if (c == '"' && i + 1 < text.length() && text.charAt(i + 1) == '"') {
                    value.append('"');
                    i++;
                } else if (c == '"') {
                    quoted = false;
                } else {
                    value.append(c);
                }
            } else if (c == '"' && value.isEmpty()) {
                quoted = true;
            } else if (c == ',') {
                line.add(value.toString());
                value.setLength(0);
            } else if (c == '\n' || c == '\r') {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') {
                    i++;
                }
                line.add(value.toString());
                value.setLength(0);
                lines.add(line);
                line = new ArrayList<>();
            } else {
                value.append(c);
            }
        }
        if (quoted) {
            throw new Invalid("A quoted value in the CSV data is not closed.");
        }
        line.add(value.toString());
        lines.add(line);

        List<String> names = lines.getFirst().stream().map(String::strip).toList();
        if (names.stream().anyMatch(String::isEmpty)) {
            throw new Invalid("Name every column in the first line of the CSV data.");
        }
        List<Map<String, String>> rows = new ArrayList<>();
        for (int number = 1; number < lines.size(); number++) {
            List<String> values = lines.get(number);
            if (values.size() == 1 && values.getFirst().isBlank()) {
                continue; // an empty line
            }
            if (values.size() != names.size()) {
                throw new Invalid("Line " + (number + 1) + " of the CSV data has " + values.size() + " values, not "
                        + names.size() + ".");
            }
            Map<String, String> row = new LinkedHashMap<>();
            for (int i = 0; i < names.size(); i++) {
                row.put(names.get(i), values.get(i));
            }
            rows.add(row);
        }
        return rows;
    }
}
