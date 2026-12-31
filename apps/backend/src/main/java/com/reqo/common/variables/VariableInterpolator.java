package com.reqo.common.variables;

import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Replaces {@code {{name}}} with variable values. Values may refer to other variables.
 * Unknown names are left in place and collected, so that all of them can be reported at once. {@code {{$name}}} gives a
 * made-up value (see {@link DynamicValues}) unless the lookup answers it, as a seeded run does.
 */
public class VariableInterpolator {

    public static final String NAME_PATTERN = "[A-Za-z_][A-Za-z0-9_.-]*";

    private static final Pattern REFERENCE = Pattern.compile("\\{\\{\\s*(\\$?" + NAME_PATTERN + ")\\s*}}");

    private final Function<String, String> lookup;
    private final Predicate<String> literal;
    private final Set<String> missing = new LinkedHashSet<>();
    private final Deque<String> resolving = new ArrayDeque<>();

    /** @param lookup gives the value of a variable, or null if it is not defined */
    public VariableInterpolator(Function<String, String> lookup) {
        this(lookup, name -> false);
    }

    /**
     * @param literal tells which variables hold data from elsewhere, such as a part of a response. Their values are used
     *                as they are: replacing {{names}} in them would let a server ask for any variable.
     */
    public VariableInterpolator(Function<String, String> lookup, Predicate<String> literal) {
        this.lookup = lookup;
        this.literal = literal;
    }

    public String apply(String text) {
        Matcher matcher = REFERENCE.matcher(text);
        StringBuilder result = new StringBuilder();
        while (matcher.find()) {
            matcher.appendReplacement(result, Matcher.quoteReplacement(resolve(matcher.group(1), matcher.group())));
        }
        return matcher.appendTail(result).toString();
    }

    public Set<String> missing() {
        return Collections.unmodifiableSet(missing);
    }

    private String resolve(String name, String reference) {
        if (resolving.contains(name)) {
            throw new CircularVariableException(name);
        }
        String value = lookup.apply(name);
        if (value == null && name.startsWith("$")) {
            // Made-up values are used as they are.
            String made = DynamicValues.unseeded().value(name);
            if (made != null) {
                return made;
            }
        }
        if (value == null) {
            missing.add(name);
            return reference;
        }
        if (literal.test(name)) {
            return value;
        }
        resolving.push(name);
        try {
            return apply(value);
        } finally {
            resolving.pop();
        }
    }
}
