package com.reqo.history;

import com.reqo.common.error.NotFoundException;
import com.reqo.common.security.SecretCipher;
import com.reqo.project.ProjectService;
import com.reqo.request.RequestDefinition;
import com.reqo.request.send.SendInput;
import com.reqo.request.send.SendResult;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/** Keeps the latest requests sent from the API client, with their responses, on this computer. */
@Service
@Transactional
public class HistoryService {

    /** The number of requests kept. Older ones are deleted. */
    static final int MAX_ENTRIES = 500;
    /** Longer response bodies are cut short, so the history stays small. */
    static final int MAX_BODY_CHARS = 1_000_000;

    private final HistoryRepository history;
    private final ProjectService projects;
    private final SecretCipher cipher;
    private final JsonMapper json;
    private final Clock clock;

    HistoryService(HistoryRepository history, ProjectService projects, SecretCipher cipher, JsonMapper json,
            Clock clock) {
        this.history = history;
        this.projects = projects;
        this.cipher = cipher;
        this.json = json;
        this.clock = clock;
    }

    /** Called after sending, never while waiting for the server. */
    public void record(SendInput input, SendResult result) {
        RequestDefinition definition = input.definition();
        RequestDefinition stored = definition.withAuth(definition.auth().mapCredentials(cipher::encrypt));
        SendResult.Response response = result.response() == null ? null : shortened(result.response());
        // Never the address as sent: it may hold an API key or a secret variable.
        String url = result.safeUrl() != null ? result.safeUrl() : definition.url();
        history.save(new HistoryEntry(new HistoryEntry.Sent(projectOrNull(input.projectId()), input.requestId(),
                input.environmentId(), name(input.name()), definition.method().name(), limit(url, 8000),
                json.writeValueAsString(stored),
                response == null ? null : response.status(),
                result.error() == null ? null : limit(result.error().code(), 40),
                result.error() == null ? null : result.error().message(),
                response == null ? null : json.writeValueAsString(response),
                response == null ? null : response.durationMs(),
                response == null ? null : response.sizeBytes()), clock.instant()));
        List<Instant> oldestKept = history.findTimes(PageRequest.of(MAX_ENTRIES - 1, 1));
        if (!oldestKept.isEmpty()) {
            history.deleteSentBefore(oldestKept.getFirst());
        }
    }

    @Transactional(readOnly = true)
    public List<HistorySummary> list() {
        return history.findSummaries();
    }

    @Transactional(readOnly = true)
    public HistoryResponse get(String id) {
        HistoryEntry entry = find(id);
        RequestDefinition stored = json.readValue(entry.getDefinition(), RequestDefinition.class);
        RequestDefinition definition = stored.withAuth(stored.auth().mapCredentials(cipher::decryptOrNull));
        SendResult result = SendResult.kept(entry.getUrl(),
                entry.getResponse() == null ? null : json.readValue(entry.getResponse(), SendResult.Response.class),
                entry.getErrorCode() == null ? null
                        : new SendResult.Failure(entry.getErrorCode(), entry.getErrorMessage()));
        return new HistoryResponse(entry.getId(), entry.getProjectId(), entry.getRequestId(),
                entry.getEnvironmentId(), entry.getName(), definition, result, entry.getCreatedAt());
    }

    public void delete(String id) {
        history.delete(find(id));
    }

    public void clear() {
        history.deleteAll();
    }

    private HistoryEntry find(String id) {
        return history.findById(id).orElseThrow(() -> new NotFoundException("Sent request", id));
    }

    /** A project that was deleted, or never existed, is left out rather than refused. */
    private String projectOrNull(String id) {
        if (id == null) {
            return null;
        }
        // Asking for the one project would roll back the transaction when it is missing.
        return projects.list().stream().anyMatch(project -> project.id().equals(id)) ? id : null;
    }

    private static SendResult.Response shortened(SendResult.Response response) {
        String body = response.body();
        if (body == null || body.length() <= MAX_BODY_CHARS) {
            return response;
        }
        return new SendResult.Response(response.status(), response.reason(), response.headers(),
                response.contentType(), body.substring(0, MAX_BODY_CHARS), true, response.sizeBytes(),
                response.durationMs());
    }

    private static String name(String name) {
        return limit(name == null ? "" : name, 120);
    }

    private static String limit(String text, int length) {
        return text.length() <= length ? text : text.substring(0, length);
    }
}
