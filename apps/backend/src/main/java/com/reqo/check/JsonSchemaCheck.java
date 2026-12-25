package com.reqo.check;

import java.math.BigDecimal;
import java.util.Iterator;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import tools.jackson.databind.JsonNode;

/**
 * Checks a JSON value against a JSON Schema. Covers the parts most API checks use: type, enum, const, required,
 * properties, additionalProperties, items, minItems, maxItems, minLength, maxLength, pattern, minimum, maximum,
 * exclusiveMinimum, exclusiveMaximum, allOf, anyOf and oneOf. Other keywords, such as format and $ref, are ignored.
 */
final class JsonSchemaCheck {

    private JsonSchemaCheck() {}

    /** The first way the value breaks the schema, or null when it fits. */
    static String problem(JsonNode value, JsonNode schema) {
        return problem(value, schema, "$");
    }

    private static String problem(JsonNode value, JsonNode schema, String at) {
        if (schema.isBoolean()) {
            return schema.asBoolean() ? null : at + " is not allowed.";
        }
        if (!schema.isObject()) {
            return null;
        }
        JsonNode type = schema.get("type");
        if (type != null && !typeFits(value, type)) {
            return at + " is " + ResponseChecks.typeOf(value) + ", not " + (type.isArray() ? join(type) : type.asString())
                    + ".";
        }
        JsonNode allowed = schema.get("enum");
        if (allowed != null && allowed.isArray() && !contains(allowed, value)) {
            return at + " is " + value + ", not one of " + allowed + ".";
        }
        JsonNode constant = schema.get("const");
        if (constant != null && !same(constant, value)) {
            return at + " is " + value + ", not " + constant + ".";
        }
        String found = numbers(value, schema, at);
        if (found == null) {
            found = text(value, schema, at);
        }
        if (found == null) {
            found = object(value, schema, at);
        }
        if (found == null) {
            found = array(value, schema, at);
        }
        if (found == null) {
            found = combined(value, schema, at);
        }
        return found;
    }

    private static boolean typeFits(JsonNode value, JsonNode type) {
        if (type.isArray()) {
            for (JsonNode one : type) {
                if (typeFits(value, one)) {
                    return true;
                }
            }
            return false;
        }
        String name = type.asString();
        String actual = ResponseChecks.typeOf(value);
        return actual.equals(name) || name.equals("integer") && value.isNumber() && isWhole(value);
    }

    private static boolean isWhole(JsonNode value) {
        BigDecimal number = value.decimalValue();
        return number.signum() == 0 || number.scale() <= 0 || number.stripTrailingZeros().scale() <= 0;
    }

    private static String numbers(JsonNode value, JsonNode schema, String at) {
        if (!value.isNumber()) {
            return null;
        }
        BigDecimal number = value.decimalValue();
        if (below(number, schema.get("minimum"), false)) {
            return at + " is " + number.toPlainString() + ", below the minimum of " + schema.get("minimum") + ".";
        }
        if (below(number, schema.get("exclusiveMinimum"), true)) {
            return at + " is " + number.toPlainString() + ", not above " + schema.get("exclusiveMinimum") + ".";
        }
        if (above(number, schema.get("maximum"), false)) {
            return at + " is " + number.toPlainString() + ", above the maximum of " + schema.get("maximum") + ".";
        }
        if (above(number, schema.get("exclusiveMaximum"), true)) {
            return at + " is " + number.toPlainString() + ", not below " + schema.get("exclusiveMaximum") + ".";
        }
        return null;
    }

    private static boolean below(BigDecimal number, JsonNode limit, boolean exclusive) {
        return limit != null && limit.isNumber()
                && (exclusive ? number.compareTo(limit.decimalValue()) <= 0 : number.compareTo(limit.decimalValue()) < 0);
    }

    private static boolean above(BigDecimal number, JsonNode limit, boolean exclusive) {
        return limit != null && limit.isNumber()
                && (exclusive ? number.compareTo(limit.decimalValue()) >= 0 : number.compareTo(limit.decimalValue()) > 0);
    }

    private static String text(JsonNode value, JsonNode schema, String at) {
        if (!value.isString()) {
            return null;
        }
        String text = value.asString();
        int length = text.codePointCount(0, text.length());
        JsonNode min = schema.get("minLength");
        if (min != null && min.canConvertToInt() && length < min.asInt()) {
            return at + " has " + length + " characters, fewer than " + min.asInt() + ".";
        }
        JsonNode max = schema.get("maxLength");
        if (max != null && max.canConvertToInt() && length > max.asInt()) {
            return at + " has " + length + " characters, more than " + max.asInt() + ".";
        }
        JsonNode pattern = schema.get("pattern");
        if (pattern != null && pattern.isString()) {
            try {
                if (!Pattern.compile(pattern.asString()).matcher(ResponseChecks.limited(text)).find()) {
                    return at + " does not match " + pattern.asString() + ".";
                }
            } catch (PatternSyntaxException e) {
                return "The pattern " + pattern.asString() + " is not valid.";
            } catch (ResponseChecks.PatternTimeout | StackOverflowError e) {
                return "The pattern " + pattern.asString() + " took too long on " + at + ".";
            }
        }
        return null;
    }

    private static String object(JsonNode value, JsonNode schema, String at) {
        if (!value.isObject()) {
            return null;
        }
        JsonNode required = schema.get("required");
        if (required != null && required.isArray()) {
            for (JsonNode name : required) {
                if (!value.has(name.asString())) {
                    return at + " has no " + name.asString() + ".";
                }
            }
        }
        JsonNode properties = schema.get("properties");
        JsonNode additional = schema.get("additionalProperties");
        for (Map.Entry<String, JsonNode> field : value.properties()) {
            JsonNode own = properties != null && properties.isObject() ? properties.get(field.getKey()) : null;
            JsonNode rule = own != null ? own : additional;
            if (rule != null) {
                String found = own == null && rule.isBoolean() && !rule.asBoolean()
                        ? at + " has " + field.getKey() + ", which the schema does not allow."
                        : problem(field.getValue(), rule, at + "." + field.getKey());
                if (found != null) {
                    return found;
                }
            }
        }
        return null;
    }

    private static String array(JsonNode value, JsonNode schema, String at) {
        if (!value.isArray()) {
            return null;
        }
        JsonNode min = schema.get("minItems");
        if (min != null && min.canConvertToInt() && value.size() < min.asInt()) {
            return at + " has " + value.size() + " items, fewer than " + min.asInt() + ".";
        }
        JsonNode max = schema.get("maxItems");
        if (max != null && max.canConvertToInt() && value.size() > max.asInt()) {
            return at + " has " + value.size() + " items, more than " + max.asInt() + ".";
        }
        JsonNode items = schema.get("items");
        if (items != null) {
            for (int i = 0; i < value.size(); i++) {
                String found = problem(value.get(i), items, at + "[" + i + "]");
                if (found != null) {
                    return found;
                }
            }
        }
        return null;
    }

    private static String combined(JsonNode value, JsonNode schema, String at) {
        JsonNode all = schema.get("allOf");
        if (all != null && all.isArray()) {
            for (JsonNode one : all) {
                String found = problem(value, one, at);
                if (found != null) {
                    return found;
                }
            }
        }
        JsonNode any = schema.get("anyOf");
        if (any != null && any.isArray() && count(value, any, at) == 0) {
            return at + " fits none of anyOf.";
        }
        JsonNode exactlyOne = schema.get("oneOf");
        if (exactlyOne != null && exactlyOne.isArray()) {
            int fits = count(value, exactlyOne, at);
            if (fits != 1) {
                return at + " fits " + fits + " of oneOf, not exactly 1.";
            }
        }
        return null;
    }

    private static int count(JsonNode value, JsonNode schemas, String at) {
        int fits = 0;
        for (JsonNode one : schemas) {
            if (problem(value, one, at) == null) {
                fits++;
            }
        }
        return fits;
    }

    private static boolean contains(JsonNode list, JsonNode value) {
        for (JsonNode one : list) {
            if (same(one, value)) {
                return true;
            }
        }
        return false;
    }

    /** Numbers are equal by value, so 1 and 1.0 match. */
    private static boolean same(JsonNode a, JsonNode b) {
        if (a.isNumber() && b.isNumber()) {
            return a.decimalValue().compareTo(b.decimalValue()) == 0;
        }
        return a.equals(b);
    }

    private static String join(JsonNode types) {
        StringBuilder text = new StringBuilder();
        Iterator<JsonNode> each = types.iterator();
        while (each.hasNext()) {
            text.append(each.next().asString()).append(each.hasNext() ? " or " : "");
        }
        return text.toString();
    }
}
