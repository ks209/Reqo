package com.reqo.request.send;

import com.reqo.common.variables.VariableInterpolator;
import com.reqo.request.RequestAuth;
import com.reqo.request.RequestAuth.OAuth2;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Gets OAuth 2.0 access tokens and keeps them in memory, by token endpoint, client, scope and user, until they
 * expire. An expired token is renewed with its refresh token when the server gave one, else asked for again.
 */
@Component
public class OAuthTokens {

    /** A token is renewed this long before it expires, so it does not run out on the way. */
    private static final Duration EARLY = Duration.ofSeconds(30);
    private static final Duration LIMIT = Duration.ofSeconds(30);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private record Token(String accessToken, String refreshToken, Instant expires) {}

    private final Map<String, Token> tokens = new ConcurrentHashMap<>();
    private final HttpSender sender;
    private final Clock clock;

    OAuthTokens(HttpSender sender, Clock clock) {
        this.sender = sender;
        this.clock = clock;
    }

    /** An access token for the request's settings, with variables filled in. */
    String token(RequestAuth auth, VariableInterpolator variables) {
        Settings settings = Settings.of(auth, variables);
        Token kept = tokens.get(settings.key());
        Instant now = clock.instant();
        if (kept != null && (kept.expires() == null || now.isBefore(kept.expires().minus(EARLY)))) {
            return kept.accessToken();
        }
        Token token = null;
        if (kept != null && kept.refreshToken() != null) {
            try {
                token = ask(settings, List.of("grant_type", "refresh_token", "refresh_token", kept.refreshToken()),
                        kept.refreshToken());
            } catch (SendException e) {
                // An expired or revoked refresh token: ask again from the start.
            }
        }
        if (token == null) {
            token = ask(settings, settings.grantForm(), null);
        }
        tokens.put(settings.key(), token);
        return token.accessToken();
    }

    /** Forgets the token for these settings, after the server refused it. */
    void forget(RequestAuth auth, VariableInterpolator variables) {
        tokens.remove(Settings.of(auth, variables).key());
    }

    private Token ask(Settings settings, List<String> pairs, String previousRefresh) {
        List<String> form = new ArrayList<>(pairs);
        if (!settings.scope().isBlank()) {
            form.addAll(List.of("scope", settings.scope()));
        }
        HttpRequest.Builder builder;
        try {
            builder = HttpRequest.newBuilder(URI.create(settings.tokenUrl()));
        } catch (IllegalArgumentException e) {
            throw new SendException("OAUTH_FAILED", "The token URL is not a valid http or https address.");
        }
        if (settings.clientIn() == OAuth2.ClientIn.HEADER) {
            String pair = UrlBuilder.encode(settings.clientId()) + ":" + UrlBuilder.encode(settings.clientSecret());
            builder.header("Authorization",
                    "Basic " + Base64.getEncoder().encodeToString(pair.getBytes(StandardCharsets.UTF_8)));
        } else {
            form.addAll(List.of("client_id", settings.clientId(), "client_secret", settings.clientSecret()));
        }
        StringBuilder body = new StringBuilder();
        for (int i = 0; i < form.size(); i += 2) {
            body.append(i == 0 ? "" : "&").append(UrlBuilder.encode(form.get(i))).append('=')
                    .append(UrlBuilder.encode(form.get(i + 1)));
        }
        HttpRequest request = builder.header("Content-Type", "application/x-www-form-urlencoded")
                .header("Accept", "application/json").POST(BodyPublishers.ofString(body.toString())).build();

        SendResult.Response response = sender.send(request, null, () -> false, false, LIMIT, null, new Redactor(java.util.List.of()), null)
                .response();
        JsonNode answer;
        try {
            answer = JSON.readTree(response.body() == null ? "" : response.body());
        } catch (JacksonException e) {
            answer = null;
        }
        String accessToken = answer == null ? null : text(answer, "access_token");
        if (response.status() / 100 != 2 || accessToken == null) {
            String reason = answer == null ? null : text(answer, "error_description");
            if (reason == null && answer != null) {
                reason = text(answer, "error");
            }
            throw new SendException("OAUTH_FAILED", "The token endpoint answered " + response.status()
                    + (reason == null ? " without an access token." : ": " + reason));
        }
        JsonNode expiresIn = answer.get("expires_in");
        Instant expires = expiresIn != null && expiresIn.canConvertToLong()
                ? clock.instant().plusSeconds(expiresIn.asLong()) : null;
        String refresh = text(answer, "refresh_token");
        return new Token(accessToken, refresh == null ? previousRefresh : refresh, expires);
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value != null && value.isString() && !value.asString().isBlank() ? value.asString() : null;
    }

    private record Settings(OAuth2.Grant grant, String tokenUrl, String clientId, String clientSecret, String scope,
            OAuth2.ClientIn clientIn, String username, String password) {

        static Settings of(RequestAuth auth, VariableInterpolator variables) {
            OAuth2 oauth2 = auth.oauth2();
            String tokenUrl = variables.apply(oauth2.tokenUrl()).strip();
            if (!tokenUrl.startsWith("http://") && !tokenUrl.startsWith("https://")) {
                throw new SendException("OAUTH_FAILED", "Enter the token URL, starting with http:// or https://.");
            }
            boolean password = oauth2.grant() == OAuth2.Grant.PASSWORD;
            if (oauth2.clientSecret() == null || password && auth.password() == null) {
                throw new SendException("SECRET_UNREADABLE", "A saved OAuth 2.0 secret cannot be read. Enter it again.");
            }
            return new Settings(oauth2.grant(), tokenUrl, variables.apply(oauth2.clientId()),
                    variables.apply(oauth2.clientSecret()), variables.apply(oauth2.scope()), oauth2.clientIn(),
                    password ? variables.apply(auth.username()) : "", password ? variables.apply(auth.password()) : "");
        }

        List<String> grantForm() {
            return grant == OAuth2.Grant.PASSWORD
                    ? List.of("grant_type", "password", "username", username, "password", password)
                    : List.of("grant_type", "client_credentials");
        }

        /** Holds the secrets too, so changing one asks for a new token. Kept only in memory. */
        String key() {
            return String.join("\n", grant.name(), tokenUrl, clientId, clientSecret, scope, clientIn.name(), username,
                    password);
        }
    }
}
