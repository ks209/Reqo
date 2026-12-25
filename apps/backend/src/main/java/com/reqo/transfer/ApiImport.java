package com.reqo.transfer;

import com.reqo.collection.CollectionInput;
import com.reqo.collection.CollectionService;
import com.reqo.environment.EnvironmentInput;
import com.reqo.environment.EnvironmentResponse;
import com.reqo.environment.EnvironmentService;
import com.reqo.request.RequestInput;
import com.reqo.request.RequestService;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.dataformat.yaml.YAMLMapper;

/** Adds the requests and environments of an OpenAPI, Swagger or Postman file to a project. */
@Service
public class ApiImport {

    private final CollectionService collections;
    private final RequestService requests;
    private final EnvironmentService environments;
    private final Validator validator;
    private final JsonMapper json;

    ApiImport(CollectionService collections, RequestService requests, EnvironmentService environments,
            Validator validator, JsonMapper json) {
        this.collections = collections;
        this.requests = requests;
        this.environments = environments;
        this.validator = validator;
        this.json = json;
    }

    /**
     * @param kind        what the file was, such as OpenAPI 3.0.3
     * @param collections the collections made, with the id of the first request in each, to open
     * @param warnings    what was left out, for the user to know
     */
    public record Result(String kind, int requests, List<String> collectionIds, String firstRequestId,
            List<String> environmentIds, List<String> warnings) {}

    @Transactional
    public Result importText(String projectId, String text) {
        JsonNode root = parse(text);
        Imported imported;
        if (OpenApiReader.accepts(root)) {
            imported = OpenApiReader.read(root, json);
        } else if (PostmanReader.acceptsCollection(root)) {
            imported = PostmanReader.readCollection(root);
        } else if (PostmanReader.acceptsEnvironment(root)) {
            imported = PostmanReader.readEnvironment(root);
        } else if (PostmanReader.acceptsOldCollection(root)) {
            throw ProjectTransfer.invalid("This is an old Postman collection. Export it from Postman as Collection v2.1.");
        } else if (root.path("openapi").isString() || root.path("swagger").isString()) {
            throw ProjectTransfer.invalid("Reqo reads OpenAPI 3 and Swagger 2. This file is version "
                    + root.path(root.has("openapi") ? "openapi" : "swagger").asString() + ".");
        } else {
            throw ProjectTransfer.invalid("This is not an OpenAPI, Swagger or Postman file.");
        }

        Set<String> collectionNames = new HashSet<>(collections.list(projectId).stream()
                .map(collection -> collection.name()).toList());
        List<String> collectionIds = new java.util.ArrayList<>();
        String firstRequestId = null;
        int count = 0;
        for (Map.Entry<String, List<Imported.Request>> entry : imported.collections.entrySet()) {
            String collectionId = collections.create(projectId,
                    new CollectionInput(Names.unique(entry.getKey(), collectionNames))).id();
            collectionIds.add(collectionId);
            for (Imported.Request request : entry.getValue()) {
                RequestInput input = new RequestInput(request.name(), Secrets.withoutFiles(request.definition()));
                Set<ConstraintViolation<RequestInput>> problems = validator.validate(input);
                if (!problems.isEmpty()) {
                    imported.warn("“" + request.name() + "” was left out: " + problems.iterator().next().getMessage());
                    continue;
                }
                String id = requests.create(collectionId, input).id();
                firstRequestId = firstRequestId == null ? id : firstRequestId;
                count++;
            }
        }

        Set<String> environmentNames = new HashSet<>(environments.list(projectId).stream()
                .map(EnvironmentResponse::name).toList());
        List<String> environmentIds = new java.util.ArrayList<>();
        for (Imported.Environment environment : imported.environments) {
            EnvironmentInput input = new EnvironmentInput(Names.unique(environment.name(), environmentNames),
                    environment.variables().stream().limit(500).toList());
            Set<ConstraintViolation<EnvironmentInput>> problems = validator.validate(input);
            if (!problems.isEmpty()) {
                imported.warn("The environment “" + environment.name() + "” was left out: "
                        + problems.iterator().next().getMessage());
                continue;
            }
            environmentIds.add(environments.create(projectId, input).id());
        }
        if (count == 0 && environmentIds.isEmpty()) {
            throw ProjectTransfer.invalid(imported.warnings.isEmpty() ? "The file has no requests."
                    : "Nothing could be imported. " + imported.warnings.getFirst());
        }
        return new Result(imported.kind, count, collectionIds, firstRequestId, environmentIds, imported.warnings);
    }

    /** JSON, or YAML, which most OpenAPI files are. */
    private JsonNode parse(String text) {
        String trimmed = text.strip();
        if (trimmed.startsWith("{")) {
            try {
                return json.readTree(trimmed);
            } catch (JacksonException e) {
                throw ProjectTransfer.invalid("The file is not valid JSON: " + e.getOriginalMessage());
            }
        }
        try {
            JsonNode node = YAMLMapper.builder().build().readTree(trimmed);
            if (node == null || !node.isObject()) {
                throw ProjectTransfer.invalid("This is not an OpenAPI, Swagger or Postman file.");
            }
            return node;
        } catch (JacksonException e) {
            throw ProjectTransfer.invalid("The file is neither JSON nor YAML.");
        }
    }
}
