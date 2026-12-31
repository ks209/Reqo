package com.reqo.request.send;

import com.reqo.check.ResponseChecks;
import com.reqo.common.security.SecretUnreadableException;
import com.reqo.common.variables.CircularVariableException;
import com.reqo.common.variables.VariableInterpolator;
import com.reqo.environment.EnvironmentService;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestDefinition;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Stream;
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
        return send(input.definition(), new SendContext(lookup(input.environmentId()), name -> false,
                secretNames(input.environmentId()), input.sendId(), () -> false, cookieJars.jar(input.environmentId())));
    }

    /** The variables of an environment, or none when the id is null. */
    public Function<String, String> lookup(String environmentId) {
        return environmentId == null ? name -> null : environments.variableLookup(environmentId);
    }

    /** The secret variables of an environment, or none when the id is null. */
    public Set<String> secretNames(String environmentId) {
        return environmentId == null ? Set.of() : environments.secretNames(environmentId);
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

    /** Sends a request with the given variables, as a workflow does with its own. */
    public SendResult send(RequestDefinition definition, SendContext context) {
        boolean oauth = definition.auth().type() == RequestAuth.Type.OAUTH2;
        for (int attempt = 0; ; attempt++) {
            RequestAssembler assembler = new RequestAssembler(interpolator(context));
            Redactor redactor = redactor(definition.auth(), context);
            HttpRequest request;
            try {
                RequestDefinition sent = oauth
                        ? definition.withAuth(definition.auth().withBearer(
                                oauthTokens.token(definition.auth(), interpolator(context))))
                        : definition;
                if (oauth) {
                    redactor = redactor(sent.auth(), context);
                }
                request = assemble(assembler, sent);
            } catch (SendException e) {
                return SendResult.failure(null, null, e.code(), redactor.text(e.getMessage()));
            }
            SendResult result = send(definition, context, assembler, redactor, request);
            // A token the server refused, though it had not expired yet, is asked for again once.
            if (oauth && attempt == 0 && result.response() != null && result.response().status() == 401) {
                oauthTokens.forget(definition.auth(), interpolator(context));
                continue;
            }
            return result;
        }
    }

    private SendResult send(RequestDefinition definition, SendContext context, RequestAssembler assembler,
            Redactor redactor, HttpRequest request) {
        Integer seconds = definition.options().timeoutSeconds();
        try {
            HttpSender.Answer answer = sender.send(request, context.sendId(), context.stopped(),
                    definition.options().followRedirects(), seconds == null ? null : Duration.ofSeconds(seconds),
                    assembler.secretHeader(), redactor, definition.options().keepCookies() ? context.cookies() : null);
            VariableInterpolator expected = interpolator(context);
            String url = answer.url().toString();
            return new SendResult(url, redactor.url(url), answer.response(), null,
                    ResponseChecks.evaluate(answer.response(), definition.checks(), text -> interpolate(expected, text)),
                    note(answer.stoppedBy()));
        } catch (SendException e) {
            String url = request.uri().toString();
            return SendResult.failure(url, redactor.url(url), e.code(), redactor.text(e.getMessage()));
        }
    }

    private static VariableInterpolator interpolator(SendContext context) {
        return new VariableInterpolator(context.variables(), context.literal());
    }

    /** Knows the secret variables and the request's own credentials, as they are sent. */
    private static Redactor redactor(RequestAuth auth, SendContext context) {
        VariableInterpolator variables = interpolator(context);
        Stream<String> values = Stream.concat(context.secretNames().stream().map(name -> "{{" + name + "}}"),
                Stream.of(auth.token(), auth.password(), auth.keyValue()).filter(Objects::nonNull));
        return new Redactor(values.map(value -> interpolate(variables, value)).toList());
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
