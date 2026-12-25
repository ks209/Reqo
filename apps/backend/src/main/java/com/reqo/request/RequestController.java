package com.reqo.request;

import com.reqo.history.HistoryService;
import com.reqo.request.send.CookieJars;
import com.reqo.request.send.HttpSender;
import com.reqo.request.send.SendInput;
import com.reqo.request.send.SendResult;
import com.reqo.request.send.SendService;
import jakarta.validation.Valid;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import jakarta.validation.constraints.Pattern;

@RestController
class RequestController {

    private final RequestService requests;
    private static final Logger log = LoggerFactory.getLogger(RequestController.class);

    private final SendService sender;
    private final HistoryService history;
    private final CookieJars cookieJars;

    RequestController(RequestService requests, SendService sender, HistoryService history, CookieJars cookieJars) {
        this.cookieJars = cookieJars;
        this.history = history;
        this.requests = requests;
        this.sender = sender;
    }

    @GetMapping("/api/projects/{projectId}/requests")
    List<RequestSummary> list(@PathVariable String projectId) {
        return requests.listByProject(projectId);
    }

    @PostMapping("/api/collections/{collectionId}/requests")
    @ResponseStatus(HttpStatus.CREATED)
    RequestResponse create(@PathVariable String collectionId, @Valid @RequestBody RequestInput input) {
        return requests.create(collectionId, input);
    }

    @GetMapping("/api/requests/{id}")
    RequestResponse get(@PathVariable String id) {
        return requests.get(id);
    }

    @PutMapping("/api/requests/{id}")
    RequestResponse update(@PathVariable String id, @Valid @RequestBody RequestInput input) {
        return requests.update(id, input);
    }

    @DeleteMapping("/api/requests/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable String id) {
        requests.delete(id);
    }

    /** Sends a request as edited, saved or not. A failed send is a normal result, not an HTTP error. */
    @PostMapping("/api/requests/send")
    SendResult send(@Valid @RequestBody SendInput input) {
        SendResult result = sender.send(input);
        try {
            history.record(input, result);
        } catch (RuntimeException e) {
            // The response matters more than its place in the history.
            log.warn("Could not add a sent request to the history", e);
        }
        return result;
    }

    /** The cookies kept for an environment, or for none when environmentId is left out. */
    @GetMapping("/api/cookies")
    List<CookieJars.StoredCookie> cookies(@RequestParam(required = false) String environmentId) {
        return cookieJars.list(environmentId);
    }

    @DeleteMapping("/api/cookies")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void clearCookies(@RequestParam(required = false) String environmentId) {
        cookieJars.clear(environmentId);
    }

    /** What has arrived of a response that is still coming in, such as an event stream. Empty when nothing has. */
    @GetMapping("/api/requests/send/{sendId}/progress")
    ResponseEntity<HttpSender.Progress> progress(@PathVariable @Pattern(regexp = SendInput.SEND_ID) String sendId) {
        HttpSender.Progress progress = sender.progress(sendId);
        return progress == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(progress);
    }

    /** Stops a send that is still waiting. Nothing happens when it has already finished. */
    @PostMapping("/api/requests/send/{sendId}/cancel")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancel(@PathVariable @Pattern(regexp = SendInput.SEND_ID) String sendId) {
        sender.cancel(sendId);
    }
}
