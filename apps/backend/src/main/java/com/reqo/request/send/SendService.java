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

    SendService(EnvironmentService environments, HttpSender sender) {
        this.environments = environments;
        this.sender = sender;
    }

    public SendResult send(SendInput input) {
        return send(input.definition(), new SendContext(lookup(input.environmentId()), name -> false,
                secretNames(input.environmentId()), input.sendId(), () -> false));
    }

    /** The variables of an environment, or none when the id is null. */
    public Function<String, String> lookup(String environmentId) {
        return environmentId == null ? name -> null : environments.variableLookup(environmentId);
    }

    /** The secret variables of an environment, or none when the id is null. */
    public Set<String> secretNames(String environmentId) {
        return environmentId == null ? Set.of() : environments.secretNames(environmentId);
    }

    /** Stops a send that is still waiting for its response. Returns whether there was one. */
    public boolean cancel(String sendId) {
        return sender.cancel(sendId);
    }

    /** Sends a request with the given variables, as a workflow does with its own. */
    public SendResult send(RequestDefinition definition, SendContext context) {
        RequestAssembler assembler = new RequestAssembler(interpolator(context));
        Redactor redactor = redactor(definition.auth(), context);
        HttpRequest request;
        try {
            request = assemble(assembler, definition);
        } catch (SendException e) {
            return SendResult.failure(null, null, e.code(), redactor.text(e.getMessage()));
        }
        Integer seconds = definition.options().timeoutSeconds();
        try {
            HttpSender.Answer answer = sender.send(request, context.sendId(), context.stopped(),
                    definition.options().followRedirects(), seconds == null ? null : Duration.ofSeconds(seconds),
                    assembler.secretHeader(), redactor);
            VariableInterpolator expected = interpolator(context);
            String url = answer.url().toString();
            return new SendResult(url, redactor.url(url), answer.response(), null,
                    ResponseChecks.evaluate(answer.response(), definition.checks(), text -> interpolate(expected, text)));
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
