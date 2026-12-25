package com.reqo.request.send;

import com.reqo.check.ResponseChecks;
import com.reqo.common.security.SecretUnreadableException;
import com.reqo.common.variables.CircularVariableException;
import com.reqo.common.variables.VariableInterpolator;
import com.reqo.environment.EnvironmentService;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestDefinition;
import java.net.CookieHandler;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.function.Function;
import org.springframework.stereotype.Service;

/** Not transactional: a database lock must never be held while waiting for someone else's server. */
@Service
public class SendService {

    private final EnvironmentService environments;
    private final HttpSender sender;
    private final CookieJars cookieJars;
    private final OAuthTokens oauthTokens;

    SendService(EnvironmentService environments, HttpSender sender, CookieJars cookieJars, OAuthTokens oauthTokens) {
        this.oauthTokens = oauthTokens;
        this.environments = environments;
        this.sender = sender;
        this.cookieJars = cookieJars;
    }

    public SendResult send(SendInput input) {
        return send(input.definition(), lookup(input.environmentId()), input.sendId(),
                cookieJars.jar(input.environmentId()));
    }

    /** The variables of an environment, or none when the id is null. */
    public Function<String, String> lookup(String environmentId) {
        return environmentId == null ? name -> null : environments.variableLookup(environmentId);
    }

    /** Sends a request with the given variables, as a workflow does with its own. */
    public SendResult send(RequestDefinition definition, Function<String, String> lookup) {
        return send(definition, lookup, null, null);
    }

    /** As {@link #send(RequestDefinition, Function)}, keeping cookies in {@code cookies} when the request asks to. */
    public SendResult send(RequestDefinition definition, Function<String, String> lookup, CookieHandler cookies) {
        return send(definition, lookup, null, cookies);
    }

    /** What has arrived of a response that is still coming in, such as an event stream, or null. */
    public HttpSender.Progress progress(String sendId) {
        return sender.progress(sendId);
    }

    private static String note(String stoppedBy) {
        if (stoppedBy == null) {
            return null;
        }
        return stoppedBy.equals("CANCEL") ? "Stopped by you. This is what had arrived."
                : "The time limit ended the response. This is what had arrived.";
    }

    /** Stops a send that is still waiting for its response. Returns whether there was one. */
    public boolean cancel(String sendId) {
        return sender.cancel(sendId);
    }

    private SendResult send(RequestDefinition definition, Function<String, String> lookup, String sendId,
            CookieHandler cookies) {
        boolean oauth = definition.auth().type() == RequestAuth.Type.OAUTH2;
        for (int attempt = 0; ; attempt++) {
            RequestAssembler assembler = assembler(lookup);
            HttpRequest request;
            try {
                RequestDefinition sent = oauth
                        ? definition.withAuth(definition.auth().withBearer(
                                oauthTokens.token(definition.auth(), new VariableInterpolator(lookup))))
                        : definition;
                request = assemble(assembler, sent);
            } catch (SendException e) {
                return SendResult.failure(null, e);
            }
            SendResult result = send(definition, lookup, sendId, cookies, assembler, request);
            // A token the server refused, though it had not expired yet, is asked for again once.
            if (oauth && attempt == 0 && result.response() != null && result.response().status() == 401) {
                oauthTokens.forget(definition.auth(), new VariableInterpolator(lookup));
                continue;
            }
            return result;
        }
    }

    private SendResult send(RequestDefinition definition, Function<String, String> lookup, String sendId,
            CookieHandler cookies, RequestAssembler assembler, HttpRequest request) {
        Integer seconds = definition.options().timeoutSeconds();
        try {
            HttpSender.Answer answer = sender.send(request, sendId, definition.options().followRedirects(),
                    seconds == null ? null : Duration.ofSeconds(seconds), assembler.secretHeader(),
                    definition.options().keepCookies() ? cookies : null);
            VariableInterpolator expected = new VariableInterpolator(lookup);
            return new SendResult(answer.url().toString(), answer.response(), null,
                    ResponseChecks.evaluate(answer.response(), definition.checks(), text -> interpolate(expected, text)),
                    note(answer.stoppedBy()));
        } catch (SendException e) {
            return SendResult.failure(request.uri().toString(), e);
        }
    }

    private static RequestAssembler assembler(Function<String, String> lookup) {
        return new RequestAssembler(new VariableInterpolator(lookup));
    }

    private static HttpRequest assemble(RequestAssembler assembler, RequestDefinition definition) {
        try {
            return assembler.assemble(definition);
        } catch (CircularVariableException e) {
            throw new SendException("CIRCULAR_VARIABLE", e.getMessage());
        } catch (SecretUnreadableException e) {
            throw new SendException("SECRET_UNREADABLE",
                    "A secret variable in this environment cannot be read. Enter its value again.");
        }
    }

    /** A check whose expected value cannot be filled in is compared with the text as written. */
    private static String interpolate(VariableInterpolator variables, String text) {
        try {
            return variables.apply(text);
        } catch (CircularVariableException | SecretUnreadableException e) {
            return text;
        }
    }
}
