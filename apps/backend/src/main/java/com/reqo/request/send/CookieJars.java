package com.reqo.request.send;

import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * The cookies that requests with "Keep cookies" on have received, one jar for each environment and one for none.
 * They live in memory only, until the app closes or they are cleared.
 */
@Component
public class CookieJars {

    private static final String NO_ENVIRONMENT = "";

    private final Map<String, CookieManager> jars = new ConcurrentHashMap<>();

    /** A jar of its own, such as for one workflow run. */
    public static CookieManager newJar() {
        return new CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
    }

    CookieManager jar(String environmentId) {
        return jars.computeIfAbsent(key(environmentId), key -> newJar());
    }

    /** @param expiresInSeconds -1 for a cookie that lasts until the app closes */
    public record StoredCookie(String domain, String path, String name, String value, long expiresInSeconds,
            boolean secure, boolean httpOnly) {}

    public List<StoredCookie> list(String environmentId) {
        CookieManager jar = jars.get(key(environmentId));
        if (jar == null) {
            return List.of();
        }
        return jar.getCookieStore().getCookies().stream()
                .map(cookie -> new StoredCookie(cookie.getDomain(), cookie.getPath(), cookie.getName(),
                        cookie.getValue(), cookie.getMaxAge(), cookie.getSecure(), cookie.isHttpOnly()))
                .sorted(Comparator.comparing(StoredCookie::domain, Comparator.nullsFirst(Comparator.naturalOrder()))
                        .thenComparing(StoredCookie::name))
                .toList();
    }

    public void clear(String environmentId) {
        jars.remove(key(environmentId));
    }

    private static String key(String environmentId) {
        return environmentId == null ? NO_ENVIRONMENT : environmentId;
    }

    static String header(List<HttpCookie> cookies) {
        return String.join("; ", cookies.stream().map(c -> c.getName() + "=" + c.getValue()).toList());
    }
}
