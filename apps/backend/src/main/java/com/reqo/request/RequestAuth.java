package com.reqo.request;

import java.util.function.UnaryOperator;

/**
 * Holds the fields of every authentication type, so switching type keeps what was typed for the others.
 * {@code token}, {@code password}, {@code keyValue} and the OAuth 2.0 client secret are credentials. One is null in a
 * response when the stored value can no longer be decrypted.
 *
 * @param oauth2 how to get an OAuth 2.0 access token; the password grant uses {@code username} and {@code password}
 */
public record RequestAuth(Type type, String token, String username, String password, String keyName,
        String keyValue, KeyIn keyIn, OAuth2 oauth2) {

    public enum Type { NONE, BEARER, BASIC, API_KEY, OAUTH2 }

    public enum KeyIn { HEADER, QUERY }

    public static final RequestAuth NONE =
            new RequestAuth(Type.NONE, "", "", "", "", "", KeyIn.HEADER, OAuth2.NONE);

    /**
     * Reqo asks the token endpoint for an access token and sends it as a bearer token. Tokens are kept in memory
     * until they expire, then renewed with the refresh token when there is one. A 401 response renews it once.
     *
     * @param clientIn whether the client id and secret go in a Basic Authorization header or in the form
     */
    public record OAuth2(Grant grant, String tokenUrl, String clientId, String clientSecret, String scope,
            ClientIn clientIn) {

        public enum Grant { CLIENT_CREDENTIALS, PASSWORD }

        public enum ClientIn { HEADER, BODY }

        public static final OAuth2 NONE = new OAuth2(Grant.CLIENT_CREDENTIALS, "", "", "", "", ClientIn.HEADER);

        public OAuth2 {
            grant = grant == null ? Grant.CLIENT_CREDENTIALS : grant;
            tokenUrl = tokenUrl == null ? "" : tokenUrl;
            clientId = clientId == null ? "" : clientId;
            scope = scope == null ? "" : scope;
            clientIn = clientIn == null ? ClientIn.HEADER : clientIn;
        }
    }

    public RequestAuth {
        type = type == null ? Type.NONE : type;
        username = username == null ? "" : username;
        keyName = keyName == null ? "" : keyName;
        keyIn = keyIn == null ? KeyIn.HEADER : keyIn;
        oauth2 = oauth2 == null ? OAuth2.NONE : oauth2;
    }

    public RequestAuth mapCredentials(UnaryOperator<String> operation) {
        return new RequestAuth(type, apply(operation, token), username, apply(operation, password), keyName,
                apply(operation, keyValue), keyIn,
                new OAuth2(oauth2.grant(), oauth2.tokenUrl(), oauth2.clientId(), apply(operation, oauth2.clientSecret()),
                        oauth2.scope(), oauth2.clientIn()));
    }

    /** The same, sending {@code accessToken} as a bearer token. */
    public RequestAuth withBearer(String accessToken) {
        return new RequestAuth(Type.BEARER, accessToken, username, password, keyName, keyValue, keyIn, oauth2);
    }

    private static String apply(UnaryOperator<String> operation, String credential) {
        return operation.apply(credential == null ? "" : credential);
    }
}
