package com.reqo.check;

/**
 * How a found value is compared with an expected one. MATCHES takes a regular expression, IS_TYPE one of string,
 * number, integer, boolean, object, array or null, the LENGTH ones count characters, items or fields, and
 * MATCHES_SCHEMA a JSON Schema.
 */
public enum Operator {
    EQUALS, NOT_EQUALS, CONTAINS, NOT_CONTAINS, GREATER_THAN, LESS_THAN, EXISTS, NOT_EXISTS, MATCHES, IS_TYPE,
    LENGTH_EQUALS, LENGTH_GREATER_THAN, LENGTH_LESS_THAN, MATCHES_SCHEMA
}
