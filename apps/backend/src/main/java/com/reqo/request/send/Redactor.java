package com.reqo.request.send;

import com.reqo.common.security.CredentialNames;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Takes secrets out of an address or a message, so that it can be stored and shown. */
class Redactor {

    static final String HIDDEN = "***";

    /** Shorter secrets are only hidden as the whole value of a parameter. Inside other text they match by chance. */
    private static final int MIN_LENGTH = 4;

    private final Set<String> secrets;
    private final List<String> written;

    Redactor(Collection<String> secrets) {
        this.secrets = secrets.stream().filter(secret -> secret != null && !secret.isBlank())
                .collect(Collectors.toUnmodifiableSet());
        this.written = this.secrets.stream().filter(secret -> secret.length() >= MIN_LENGTH)
                .flatMap(secret -> Stream.of(secret, UrlBuilder.encode(secret),
                        URLEncoder.encode(secret, StandardCharsets.UTF_8)))
                .distinct().sorted(Comparator.comparingInt(String::length).reversed()).toList();
    }

    String url(String url) {
        String result = url.replaceFirst("://[^/?#@]*@", "://" + HIDDEN + "@");
        int question = result.indexOf('?');
        if (question >= 0) {
            String query = Arrays.stream(result.substring(question + 1).split("&", -1)).map(this::pair)
                    .collect(Collectors.joining("&"));
            result = result.substring(0, question + 1) + query;
        }
        return text(result);
    }

    String text(String text) {
        String result = text;
        for (String secret : written) {
            result = result.replace(secret, HIDDEN);
        }
        return result;
    }

    boolean contains(String text) {
        return secrets.contains(text) || written.stream().anyMatch(text::contains);
    }

    private String pair(String pair) {
        int equals = pair.indexOf('=');
        if (equals < 0 || equals == pair.length() - 1) {
            return pair;
        }
        boolean secret = CredentialNames.matches(decode(pair.substring(0, equals)))
                || secrets.contains(decode(pair.substring(equals + 1)));
        return secret ? pair.substring(0, equals + 1) + HIDDEN : pair;
    }

    private static String decode(String text) {
        try {
            return URLDecoder.decode(text, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return text;
        }
    }
}
