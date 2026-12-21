package com.reqo.check;

/** @param actual what was found, or null when nothing was */
public record CheckResult(String description, boolean passed, String actual) {}
