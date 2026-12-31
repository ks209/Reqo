package com.reqo.common.security;

import java.util.regex.Pattern;

/** Tells from the name of a header, parameter or variable whether its value is probably a credential. */
public final class CredentialNames {

    /** The renderer (lib/credentials.js) and Electron (agent-bridge.js) use the same names. Change them together. */
    private static final Pattern CREDENTIAL = Pattern.compile(
            "authorization|cookie|token|secret|passw|pwd|api[-_]?key|access[-_]?key|credential|signature"
                    + "|session[-_]?id|^x-auth|^(?:auth|key|sig|jwt|pin|otp)$",
            Pattern.CASE_INSENSITIVE);

    private CredentialNames() {}

    public static boolean matches(String name) {
        return CREDENTIAL.matcher(name).find();
    }
}
