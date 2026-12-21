package com.reqo.check;

/**
 * One check on a response. Text may contain {@code {{variables}}}.
 *
 * @param path a JSONPath for BODY, a header name for HEADER, and unused otherwise
 */
public record Check(Source source, String path, Operator operator, String expected) {

    public Check {
        source = source == null ? Source.STATUS : source;
        path = path == null ? "" : path;
        operator = operator == null ? Operator.EQUALS : operator;
        expected = expected == null ? "" : expected;
    }
}
