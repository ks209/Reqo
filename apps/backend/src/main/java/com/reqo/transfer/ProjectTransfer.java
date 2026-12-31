package com.reqo.transfer;

import com.reqo.collection.CollectionInput;
import com.reqo.collection.CollectionResponse;
import com.reqo.collection.CollectionService;
import com.reqo.environment.EnvironmentInput;
import com.reqo.environment.EnvironmentResponse;
import com.reqo.environment.EnvironmentService;
import com.reqo.environment.VariableDto;
import com.reqo.mock.MockInput;
import com.reqo.mock.MockResponse;
import com.reqo.mock.MockService;
import com.reqo.project.CreateProjectRequest;
import com.reqo.project.ProjectResponse;
import com.reqo.project.ProjectService;
import com.reqo.request.RequestInput;
import com.reqo.request.RequestResponse;
import com.reqo.request.RequestService;
import com.reqo.request.RequestSummary;
import com.reqo.workflow.WorkflowInput;
import com.reqo.workflow.WorkflowResponse;
import com.reqo.workflow.WorkflowService;
import com.reqo.workflow.WorkflowSummary;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Writes a project as plain files and reads them back as a new project. Credentials stay behind: passwords, tokens,
 * keys, credential headers and secret variables are written empty unless they are {{variables}}, and file uploads
 * lose their paths. Requests keep their ids in the files, so workflows can name them and git diffs stay small.
 */
@Service
public class ProjectTransfer {

    static final String FORMAT = "reqo-project";
    static final int VERSION = 1;

    private final ProjectService projects;
    private final CollectionService collections;
    private final RequestService requests;
    private final EnvironmentService environments;
    private final WorkflowService workflows;
    private final MockService mocks;
    private final Validator validator;
    private final JsonMapper json;

    ProjectTransfer(ProjectService projects, CollectionService collections, RequestService requests,
            EnvironmentService environments, WorkflowService workflows, MockService mocks, Validator validator,
            JsonMapper json) {
        this.projects = projects;
        this.collections = collections;
        this.requests = requests;
        this.environments = environments;
        this.workflows = workflows;
        this.mocks = mocks;
        this.validator = validator;
        this.json = json;
    }

    // --- export

    @Transactional(readOnly = true)
    public ProjectFiles export(String projectId) {
        ProjectResponse project = projects.get(projectId);
        List<ProjectFiles.File> files = new ArrayList<>();
        Map<String, Object> about = new LinkedHashMap<>();
        about.put("format", FORMAT);
        about.put("version", VERSION);
        about.put("name", project.name());
        about.put("description", project.description());
        files.add(file("reqo.json", about));

        Map<String, List<RequestSummary>> byCollection = new HashMap<>();
        requests.listByProject(projectId).forEach(summary ->
                byCollection.computeIfAbsent(summary.collectionId(), id -> new ArrayList<>()).add(summary));
        Names folders = new Names();
        for (CollectionResponse collection : collections.list(projectId)) {
            String folder = "collections/" + folders.file(collection.name()) + "/";
            files.add(file(folder + "collection.json", Map.of("name", collection.name())));
            Names names = new Names();
            names.file("collection"); // the collection's own file
            for (RequestSummary summary : byCollection.getOrDefault(collection.id(), List.of())) {
                RequestResponse request = requests.get(summary.id());
                Map<String, Object> content = new LinkedHashMap<>();
                content.put("id", request.id());
                content.put("name", request.name());
                content.put("definition", Secrets.withoutSecrets(request.definition()));
                files.add(file(folder + names.file(request.name()) + ".json", content));
            }
        }

        Names environmentNames = new Names();
        for (EnvironmentResponse environment : environments.list(projectId)) {
            List<VariableDto> variables = environment.variables().stream()
                    .map(variable -> variable.secret()
                            ? new VariableDto(variable.name(), Secrets.keepVariable(variable.value()), true) : variable)
                    .toList();
            Map<String, Object> content = new LinkedHashMap<>();
            content.put("name", environment.name());
            content.put("variables", variables);
            files.add(file("environments/" + environmentNames.file(environment.name()) + ".json", content));
        }

        Names workflowNames = new Names();
        for (WorkflowSummary summary : workflows.list(projectId)) {
            WorkflowResponse workflow = workflows.get(summary.id());
            Map<String, Object> content = new LinkedHashMap<>();
            content.put("name", workflow.name());
            content.put("nodes", workflow.nodes());
            content.put("edges", workflow.edges());
            files.add(file("workflows/" + workflowNames.file(workflow.name()) + ".json", content));
        }

        Names mockNames = new Names();
        for (MockResponse.Summary summary : mocks.list(projectId)) {
            MockResponse mock = mocks.get(summary.id());
            Map<String, Object> content = new LinkedHashMap<>();
            content.put("name", mock.name());
            content.put("port", mock.port());
            content.put("definition", mock.definition());
            files.add(file("mocks/" + mockNames.file(mock.name()) + ".json", content));
        }
        return new ProjectFiles(files);
    }

    private ProjectFiles.File file(String path, Object content) {
        return new ProjectFiles.File(path, PrettyJson.write(json, content) + "\n");
    }

    // --- import

    /** Creates a new project from the files. Nothing is created when one of them cannot be read. */
    @Transactional
    public ProjectResponse importFiles(ProjectFiles input) {
        return importFiles(input, false).project;
    }

    /**
     * As {@link #importFiles(ProjectFiles)}, and secret variables that are empty in the files take the values they have
     * in a project of the same name, such as the one opened from these files before: each person keeps their own
     * secrets while the files are shared.
     */
    @Transactional
    public ImportedProject importFilesKeepingSecrets(ProjectFiles input) {
        Imported imported = importFiles(input, true);
        return ImportedProject.of(imported.project, imported.secretsKept, imported.keptFrom);
    }

    private record Imported(ProjectResponse project, int secretsKept, String keptFrom) {}

    private Imported importFiles(ProjectFiles input, boolean keepSecrets) {
        Map<String, String> files = new TreeMap<>(); // in path order, so a project imports the same way every time
        for (ProjectFiles.File file : input.files()) {
            String path = file.path().replace('\\', '/');
            if (path.startsWith("/") || path.contains("..") || path.contains(":")) {
                throw invalid("The file name " + file.path() + " is not allowed.");
            }
            files.put(path, file.content());
        }
        String about = files.get("reqo.json");
        if (about == null) {
            throw invalid("Choose a folder exported from Reqo. It has a reqo.json file.");
        }
        JsonNode aboutNode = read("reqo.json", about);
        if (!FORMAT.equals(aboutNode.path("format").asString(""))) {
            throw invalid("reqo.json is not a Reqo project.");
        }
        if (aboutNode.path("version").asInt(0) > VERSION) {
            throw invalid("This project was exported by a newer Reqo. Update Reqo to open it.");
        }
        List<ProjectResponse> existing = projects.list();
        Set<String> taken = new java.util.HashSet<>(existing.stream().map(ProjectResponse::name).toList());
        String wanted = Names.fit(aboutNode.path("name").asString(""), "Imported project");
        String name = Names.unique(wanted, taken);
        // The newest project of that name, with its secret values by environment and variable name.
        ProjectResponse earlier = !keepSecrets ? null : existing.stream()
                .filter(candidate -> candidate.name().equalsIgnoreCase(wanted))
                .max(Comparator.comparing(ProjectResponse::createdAt)).orElse(null);
        Map<String, Map<String, String>> kept = new HashMap<>();
        if (earlier != null) {
            for (EnvironmentResponse environment : environments.list(earlier.id())) {
                Map<String, String> values = kept.computeIfAbsent(environment.name().toLowerCase(java.util.Locale.ROOT),
                        key -> new HashMap<>());
                environment.variables().stream()
                        .filter(variable -> variable.secret() && variable.value() != null && !variable.value().isEmpty())
                        .forEach(variable -> values.put(variable.name(), variable.value()));
            }
        }
        int[] secretsKept = {0};
        ProjectResponse project = projects.create(valid("reqo.json",
                new CreateProjectRequest(name, aboutNode.path("description").asString(""))));

        // Collections, then their requests, remembering the new id of each request.
        Map<String, String> collectionIds = new HashMap<>();
        Map<String, String> requestIds = new HashMap<>();
        files.forEach((path, content) -> {
            if (path.startsWith("collections/") && path.endsWith("/collection.json") && depth(path) == 3) {
                String folder = path.substring(0, path.lastIndexOf('/') + 1);
                String collectionName = Names.fit(read(path, content).path("name").asString(""), "Imported");
                collectionIds.put(folder, collections.create(project.id(),
                        valid(path, new CollectionInput(collectionName))).id());
            }
        });
        files.forEach((path, content) -> {
            if (!path.startsWith("collections/") || path.endsWith("/collection.json") || !path.endsWith(".json")) {
                return;
            }
            String folder = path.substring(0, path.lastIndexOf('/') + 1);
            String collectionId = collectionIds.get(folder);
            if (collectionId == null || depth(path) != 3) {
                throw invalid(path + " is not in a collection folder with a collection.json.");
            }
            JsonNode node = read(path, content);
            RequestInput request = convert(path, node, RequestInput.class);
            request = new RequestInput(request.name(), Secrets.withoutFiles(request.definition()));
            String id = requests.create(collectionId, valid(path, request)).id();
            String former = node.path("id").asString("");
            if (!former.isEmpty()) {
                requestIds.put(former, id);
            }
        });

        Set<String> environmentNames = new java.util.HashSet<>();
        files.forEach((path, content) -> {
            if (depth(path) != 2 || !path.endsWith(".json")) {
                return;
            }
            if (path.startsWith("environments/")) {
                JsonNode node = read(path, content);
                // Files edited by hand may leave out whether a variable is secret.
                for (JsonNode variable : node.path("variables")) {
                    if (variable instanceof ObjectNode object && !object.has("secret")) {
                        object.put("secret", false);
                    }
                }
                EnvironmentInput environment = convert(path, node, EnvironmentInput.class);
                Map<String, String> values = environment.name() == null ? Map.of()
                        : kept.getOrDefault(environment.name().toLowerCase(java.util.Locale.ROOT), Map.of());
                List<VariableDto> variables = environment.variables().stream().map(variable -> {
                    String value = values.get(variable.name());
                    if (variable.secret() && (variable.value() == null || variable.value().isEmpty()) && value != null) {
                        secretsKept[0]++;
                        return new VariableDto(variable.name(), value, true);
                    }
                    return variable;
                }).toList();
                environments.create(project.id(), valid(path, new EnvironmentInput(
                        Names.unique(Names.fit(environment.name(), "Imported"), environmentNames), variables)));
            } else if (path.startsWith("workflows/")) {
                JsonNode node = read(path, content);
                for (JsonNode step : node.path("nodes")) {
                    JsonNode config = step.path("config");
                    if (config instanceof ObjectNode object && "HTTP_REQUEST".equals(config.path("type").asString(""))) {
                        // A request that was not in the files stays unknown, and the step shows the problem.
                        object.put("requestId", requestIds.getOrDefault(config.path("requestId").asString(""), ""));
                    }
                }
                WorkflowInput workflow = valid(path, convert(path, node, WorkflowInput.class));
                String id = workflows.create(project.id(), new WorkflowInput(workflow.name(), List.of(), List.of())).id();
                workflows.update(id, workflow);
            } else if (path.startsWith("mocks/")) {
                JsonNode node = read(path, content);
                if (node.path("definition") instanceof ObjectNode definition && !definition.has("cors")) {
                    definition.put("cors", false);
                }
                MockInput mock = valid(path, convert(path, node, MockInput.class));
                mocks.create(project.id(), mock);
            }
        });
        return new Imported(project, secretsKept[0], secretsKept[0] > 0 ? earlier.name() : null);
    }

    private static int depth(String path) {
        return path.split("/").length;
    }

    private JsonNode read(String path, String content) {
        try {
            return json.readTree(content);
        } catch (JacksonException e) {
            throw invalid(path + " is not valid JSON.");
        }
    }

    private <T> T convert(String path, JsonNode node, Class<T> type) {
        try {
            return json.treeToValue(node, type);
        } catch (JacksonException e) {
            throw invalid(path + " could not be read: " + e.getOriginalMessage());
        }
    }

    private <T> T valid(String path, T value) {
        Set<ConstraintViolation<T>> violations = validator.validate(value);
        if (!violations.isEmpty()) {
            ConstraintViolation<T> first = violations.stream()
                    .min(Comparator.comparing(violation -> violation.getPropertyPath().toString())).orElseThrow();
            throw invalid(path + ": " + first.getMessage());
        }
        return value;
    }

    static ErrorResponseException invalid(String message) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, message);
        problem.setProperty("code", "INVALID_IMPORT");
        return new ErrorResponseException(HttpStatus.BAD_REQUEST, problem, null);
    }
}
