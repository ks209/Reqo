package com.reqo.request.send;

import java.net.CookieHandler;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.function.Predicate;

/**
 * What a request is sent with, besides its definition.
 *
 * @param variables   gives the value of a variable, or null if it is not defined
 * @param literal     tells which variables hold data, such as a part of a response: {{names}} in them are not replaced
 * @param secretNames the variables whose values are left out of the address that is kept
 * @param sendId      names the send so that it can be cancelled, or null
 * @param stopped     whether the sender was stopped, which may happen just before the send can be cancelled
 * @param cookies     the jar that gives and keeps cookies, for requests that ask to keep them; or null
 */
public record SendContext(Function<String, String> variables, Predicate<String> literal, Set<String> secretNames,
        String sendId, BooleanSupplier stopped, CookieHandler cookies) {

    /** Without a cookie jar. */
    public SendContext(Function<String, String> variables, Predicate<String> literal, Set<String> secretNames,
            String sendId, BooleanSupplier stopped) {
        this(variables, literal, secretNames, sendId, stopped, null);
    }
}
