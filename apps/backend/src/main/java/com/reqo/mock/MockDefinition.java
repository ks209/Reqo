package com.reqo.mock;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What a mock server answers. It is data only: responses are text with {@code {{placeholders}}}, never code.
 *
 * @param cors whether web pages in a browser may read the answers. Off, because a mock made from captured calls can
 *             hold real data, which any open web page could otherwise read.
 */
public record MockDefinition(
        @Size(max = 500, message = "Use 500 routes or fewer.") List<@Valid Route> routes,
        @Size(max = 50, message = "Use 50 resources or fewer.") List<@Valid Resource> resources,
        @Size(max = 20, message = "Use 20 scenarios or fewer.") List<@Valid Scenario> scenarios,
        boolean cors) {

    static final String ID = "[A-Za-z0-9-]{1,36}";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    public MockDefinition {
        routes = routes == null ? List.of() : List.copyOf(routes);
        resources = resources == null ? List.of() : List.copyOf(resources);
        scenarios = scenarios == null ? List.of() : List.copyOf(scenarios);
    }

    static MockDefinition empty() {
        return new MockDefinition(List.of(), List.of(), List.of(), false);
    }

    /**
     * @param method a method, or ANY
     * @param path   such as /users/:id, where :id matches one part of the path. A * at the end matches the rest.
     */
    public record Route(
            @NotNull @Pattern(regexp = ID) String id,
            @NotNull @Pattern(regexp = "ANY|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS", message = "Choose a method.")
            String method,
            @NotNull @Size(max = 500, message = "Use 500 characters or fewer.")
            @Pattern(regexp = "/[^\\s?#]*", message = "Start the path with /, without a query.")
            String path,
            @NotNull @Valid Answer response,
            @Size(max = 20) List<@Valid Variant> variants) {

        public Route {
            variants = variants == null ? List.of() : List.copyOf(variants);
        }
    }

    /** What a route answers in a scenario, instead of its usual response. */
    public record Variant(@NotNull @Pattern(regexp = ID) String scenarioId, @NotNull @Valid Answer response) {}

    /** @param body text, in which {{path.id}}, {{query.page}}, {{header.name}}, {{body.field}}, {{uuid}} and {{now}} are filled in */
    public record Answer(
            @Min(value = 100, message = "Use a status from 100 to 599.") @Max(value = 599, message = "Use a status from 100 to 599.")
            int status,
            @Size(max = 50, message = "Use 50 headers or fewer.") List<@Valid Header> headers,
            @Size(max = 1_000_000, message = "Use 1,000,000 characters or fewer.") String body,
            @Min(value = 0, message = "Use a delay from 0 to 60,000 ms.") @Max(value = 60_000, message = "Use a delay from 0 to 60,000 ms.")
            int delayMs) {

        public Answer {
            headers = headers == null ? List.of() : List.copyOf(headers);
            body = body == null ? "" : body;
        }
    }

    public record Header(
            @NotNull @Size(max = 200) @Pattern(regexp = "[!#$%&'*+.^_`|~0-9A-Za-z-]*", message = "Use a valid header name.")
            String name,
            @NotNull @Size(max = 8000) @Pattern(regexp = "[^\\r\\n]*", message = "Use one line.") String value) {}

    /**
     * A list that answers like a real API: GET, POST to the path, and GET, PUT, PATCH, DELETE to path/id.
     *
     * @param seed a JSON array of objects: the items it starts with, and returns to on reset
     */
    public record Resource(
            @NotNull @Pattern(regexp = ID) String id,
            @NotNull @Size(max = 200, message = "Use 200 characters or fewer.")
            @Pattern(regexp = "/[A-Za-z0-9._~/-]*[A-Za-z0-9._~-]", message = "Use a path such as /users, without parameters.")
            String path,
            @NotNull @Size(min = 1, max = 100) @Pattern(regexp = "[A-Za-z_][A-Za-z0-9_]*", message = "Use a field name such as id.")
            String idField,
            @NotNull @Size(max = 2_000_000, message = "Use 2,000,000 characters or fewer.") String seed) {

        @AssertTrue(message = "Use a JSON array of objects, such as [{\"id\": 1}].")
        boolean isSeedValid() {
            return seedItems() != null;
        }

        /** Null if the seed is not an array of objects. */
        List<JsonNode> seedItems() {
            try {
                JsonNode array = JSON.readTree(seed.isBlank() ? "[]" : seed);
                if (!array.isArray()) {
                    return null;
                }
                List<JsonNode> items = new ArrayList<>();
                for (JsonNode item : array) {
                    if (!item.isObject()) {
                        return null;
                    }
                    items.add(item);
                }
                return items;
            } catch (RuntimeException e) {
                return null;
            }
        }
    }

    public record Scenario(
            @NotNull @Pattern(regexp = ID) String id,
            @NotNull @Size(min = 1, max = 80, message = "Name the scenario, in 80 characters or fewer.") String name) {}

    @AssertTrue(message = "Two routes, resources or scenarios have the same id.")
    boolean isIdsUnique() {
        Set<String> ids = new HashSet<>();
        return Stream.of(routes.stream().map(Route::id), resources.stream().map(Resource::id),
                        scenarios.stream().map(Scenario::id))
                .flatMap(stream -> stream)
                .allMatch(ids::add);
    }

    @AssertTrue(message = "A response is for a scenario that does not exist.")
    boolean isVariantsValid() {
        Set<String> known = new HashSet<>();
        scenarios.forEach(scenario -> known.add(scenario.id()));
        return routes.stream().flatMap(route -> route.variants().stream()).allMatch(v -> known.contains(v.scenarioId()));
    }

    @AssertTrue(message = "Two resources have the same path.")
    boolean isResourcePathsUnique() {
        return resources.stream().map(Resource::path).distinct().count() == resources.size();
    }
}
