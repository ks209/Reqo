package com.reqo.mock;

import com.reqo.mock.MockDefinition.Resource;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The current items of a running mock's resources, in memory only. Callers synchronize on the store while they use it.
 * A resource starts from its seed, and starts again whenever its seed or its id field changes.
 */
final class ResourceStore {

    private record State(String seed, String idField, List<ObjectNode> items) {}

    private final Map<String, State> states = new HashMap<>();

    synchronized List<ObjectNode> items(Resource resource) {
        State state = states.get(resource.id());
        if (state == null || !state.seed().equals(resource.seed()) || !state.idField().equals(resource.idField())) {
            state = new State(resource.seed(), resource.idField(), seedItems(resource));
            states.put(resource.id(), state);
        }
        return state.items();
    }

    /** Back to the seeds. */
    synchronized void reset() {
        states.clear();
    }

    /** Copies of the current items, by resource id. */
    synchronized Map<String, List<JsonNode>> snapshot(List<Resource> resources) {
        Map<String, List<JsonNode>> result = new HashMap<>();
        for (Resource resource : resources) {
            result.put(resource.id(), items(resource).stream().map(item -> (JsonNode) item.deepCopy()).toList());
        }
        return result;
    }

    private static List<ObjectNode> seedItems(Resource resource) {
        List<JsonNode> seed = resource.seedItems();
        List<ObjectNode> items = new ArrayList<>();
        if (seed != null) {
            seed.forEach(item -> items.add(((ObjectNode) item).deepCopy()));
        }
        return items;
    }
}
