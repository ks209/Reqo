package com.reqo.common.variables;

import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.UUID;
import java.util.function.Function;
import java.util.random.RandomGenerator;

/**
 * Values made up where they are used, written as {@code {{$name}}}: each use gives a new one. With a seed, a run makes
 * the same values every time, apart from the times.
 */
public final class DynamicValues {

    /** The names, for the page and the checker. */
    public static final List<String> NAMES = List.of("$uuid", "$timestamp", "$isoTimestamp", "$randomInt",
            "$randomString", "$randomBoolean", "$randomEmail", "$randomFirstName", "$randomLastName",
            "$randomFullName", "$randomUserName", "$randomPhone");

    private static final DynamicValues UNSEEDED = new DynamicValues(new Random(),
            Clock.systemUTC());

    private static final List<String> FIRST = List.of("Ava", "Ben", "Chloe", "Dev", "Elif", "Farah", "Gus", "Hana",
            "Ivan", "Jia", "Kofi", "Lena", "Mateo", "Nia", "Omar", "Priya", "Quinn", "Rosa", "Sven", "Tara", "Umar",
            "Vera", "Wei", "Yusuf", "Zoe");
    private static final List<String> LAST = List.of("Adams", "Bose", "Costa", "Diaz", "Evans", "Fischer", "Garcia",
            "Haddad", "Ito", "Jensen", "Kim", "Lopez", "Mehta", "Novak", "Okafor", "Park", "Quist", "Rossi", "Silva",
            "Tanaka", "Usman", "Varga", "Wong", "Young", "Zhou");
    private static final String LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

    private final RandomGenerator random;
    private final Clock clock;

    private DynamicValues(RandomGenerator random, Clock clock) {
        this.random = random;
        this.clock = clock;
    }

    /** Values that differ every time. */
    public static DynamicValues unseeded() {
        return UNSEEDED;
    }

    /** Values that repeat for the same seed, in the same order of use. */
    public static DynamicValues seeded(long seed, Clock clock) {
        return new DynamicValues(new Random(seed), clock);
    }

    /** Gives null for a name that is not one of these. Synchronized, as the seeded order must hold. */
    public synchronized String value(String name) {
        return switch (name) {
            case "$uuid" -> new UUID(random.nextLong() & ~0xF000L | 0x4000L,
                    random.nextLong() & 0x3FFFFFFFFFFFFFFFL | 0x8000000000000000L).toString();
            case "$timestamp" -> String.valueOf(clock.instant().getEpochSecond());
            case "$isoTimestamp" -> clock.instant().truncatedTo(ChronoUnit.MILLIS).toString();
            case "$randomInt" -> String.valueOf(random.nextInt(1001));
            case "$randomString" -> text(12);
            case "$randomBoolean" -> String.valueOf(random.nextBoolean());
            case "$randomFirstName" -> pick(FIRST);
            case "$randomLastName" -> pick(LAST);
            case "$randomFullName" -> pick(FIRST) + " " + pick(LAST);
            case "$randomUserName" -> pick(FIRST).toLowerCase(Locale.ROOT) + random.nextInt(10, 1000);
            case "$randomEmail" -> pick(FIRST).toLowerCase(Locale.ROOT) + "." + pick(LAST).toLowerCase(Locale.ROOT)
                    + random.nextInt(10, 1000) + "@example.com";
            case "$randomPhone" -> "+1555" + String.format("%07d", random.nextInt(10_000_000));
            default -> null;
        };
    }

    /** A lookup that answers {{$name}} from these values and everything else from {@code lookup}. */
    public Function<String, String> over(Function<String, String> lookup) {
        return name -> name.startsWith("$") ? value(name) : lookup.apply(name);
    }

    private String pick(List<String> list) {
        return list.get(random.nextInt(list.size()));
    }

    private String text(int length) {
        StringBuilder text = new StringBuilder(length);
        for (int i = 0; i < length; i++) {
            text.append(LETTERS.charAt(random.nextInt(LETTERS.length())));
        }
        return text.toString();
    }
}
