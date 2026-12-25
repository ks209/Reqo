package com.reqo.transfer;

import java.text.Normalizer;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** File names from what the user called things, unique within one folder. */
final class Names {

    private final Set<String> taken = new HashSet<>();

    /** A name of lowercase letters, digits and dashes, with -2, -3 and so on when one is taken. */
    String file(String name) {
        String base = Normalizer.normalize(name, Normalizer.Form.NFKD).replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (base.isEmpty()) {
            base = "untitled";
        }
        base = base.substring(0, Math.min(base.length(), 60));
        String candidate = base;
        for (int number = 2; !taken.add(candidate); number++) {
            candidate = base + "-" + number;
        }
        return candidate;
    }

    /** A display name that is not taken yet, with " 2", " 3" and so on. */
    static String unique(String name, Set<String> taken) {
        String candidate = name;
        for (int number = 2; taken.contains(candidate); number++) {
            String suffix = " " + number;
            candidate = name.substring(0, Math.min(name.length(), 120 - suffix.length())) + suffix;
        }
        taken.add(candidate);
        return candidate;
    }

    /** At most 120 characters, as names allow. */
    static String fit(String name, String fallback) {
        String value = name == null ? "" : name.strip().replaceAll("\\s+", " ");
        if (value.isEmpty()) {
            value = fallback;
        }
        return value.length() <= 120 ? value : value.substring(0, 119) + "…";
    }
}
