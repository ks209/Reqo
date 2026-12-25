package com.reqo.transfer;

import com.reqo.environment.VariableDto;
import com.reqo.request.RequestDefinition;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** What an OpenAPI or Postman file holds, in Reqo's terms, before it is saved. */
final class Imported {

    record Request(String name, RequestDefinition definition) {}

    record Environment(String name, List<VariableDto> variables) {}

    /** Collections by name, in the order they were found. */
    final Map<String, List<Request>> collections = new LinkedHashMap<>();
    final List<Environment> environments = new ArrayList<>();
    final List<String> warnings = new ArrayList<>();
    String kind = "";

    void add(String collection, Request request) {
        collections.computeIfAbsent(Names.fit(collection, "Imported"), name -> new ArrayList<>()).add(request);
    }

    int requestCount() {
        return collections.values().stream().mapToInt(List::size).sum();
    }

    void warn(String warning) {
        if (warnings.size() < 20 && !warnings.contains(warning)) {
            warnings.add(warning);
        }
    }
}
