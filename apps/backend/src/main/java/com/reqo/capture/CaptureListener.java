package com.reqo.capture;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.java_websocket.WebSocket;
import org.java_websocket.drafts.Draft;
import org.java_websocket.drafts.Draft_6455;
import org.java_websocket.exceptions.InvalidDataException;
import org.java_websocket.framing.CloseFrame;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.handshake.ServerHandshakeBuilder;
import org.java_websocket.server.DefaultSSLWebSocketServerFactory;
import org.java_websocket.server.WebSocketServer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

/**
 * Accepts captured calls over an encrypted WebSocket, and does nothing else: it has no access to the API and never
 * sends data.
 *
 * <p>First this side proves that it knows the pairing code, for the certificate it uses and the app's random nonce. Then
 * the app does in its first message. Everything before that is refused.
 */
class CaptureListener extends WebSocketServer {

    private static final Logger log = LoggerFactory.getLogger(CaptureListener.class);

    /** Apps cut bodies at 256 KB each, which JSON can make several times longer. */
    private static final int MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

    private static final Pattern NONCE = Pattern.compile("[0-9a-f]{32}");
    private static final Pattern INTRODUCTION = Pattern.compile("([0-9a-f]{64})\n([0-9a-f]{32})\n([^\n]{1,100})");

    private record App(String id, String name) {}

    private final Pairing pairing;
    private final String fingerprint;
    private final CaptureStore store;
    private final Map<String, String> refused;
    private final ObjectReader json;
    private final ObjectReader frames;
    private final CompletableFuture<Void> started = new CompletableFuture<>();
    private final Supplier<String> rules;

    /**
     * @param refused the apps that a person disconnected, which would otherwise connect again by themselves: their id, and
     *                their name with their address, each with that address. It outlives this listener.
     * @param rules   the message with the rules, which every app gets once it is connected
     */
    CaptureListener(InetSocketAddress address, Pairing pairing, CaptureStore store, JsonMapper json,
            Map<String, String> refused, Supplier<String> rules) throws GeneralSecurityException {
        super(address, 1, List.<Draft>of(new Draft_6455(List.of(), MAX_MESSAGE_BYTES)));
        this.pairing = pairing;
        this.refused = refused;
        this.rules = rules;
        this.fingerprint = pairing.fingerprint();
        this.store = store;
        // A number that an app leaves out counts as 0.
        this.json = json.readerFor(CapturedCall.Message.class).without(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES);
        this.frames = json.readerFor(Frame.class);
        setWebSocketFactory(new DefaultSSLWebSocketServerFactory(pairing.sslContext()));
        setDaemon(true);
        setConnectionLostTimeout(30);
        // On Windows this would let another program take over the port. Elsewhere it allows a quick restart.
        setReuseAddr(!System.getProperty("os.name").startsWith("Windows"));
    }

    /** Starts, and waits until the port is open. */
    void open() throws ExecutionException, InterruptedException, TimeoutException {
        start();
        started.get(10, TimeUnit.SECONDS);
    }

    void shutDown() {
        try {
            stop(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** The connected apps. */
    List<Phone> phones() {
        return getConnections().stream()
                .filter(connection -> connection.getAttachment() != null && connection.getRemoteSocketAddress() != null)
                .map(connection -> {
                    App app = connection.getAttachment();
                    InetAddress address = connection.getRemoteSocketAddress().getAddress();
                    return new Phone(app.id(), app.name(), address.isLoopbackAddress() ? null : address.getHostAddress(), true);
                })
                .toList();
    }

    /** Closes an app's connection, and refuses it from then on, until it is asked to connect again. */
    void disconnect(String id) {
        for (WebSocket connection : getConnections()) {
            if (connection.getAttachment() instanceof App app && app.id().equals(id)) {
                String host = host(connection);
                refused.put(app.id(), host);
                refused.put(app.name() + "@" + host, host);
                connection.close(CloseFrame.NORMAL);
            }
        }
    }

    /** Sends a message to every connected app. */
    void sendToAll(String message) {
        for (WebSocket connection : getConnections()) {
            if (connection.getAttachment() != null && connection.isOpen()) {
                connection.send(message);
            }
        }
    }

    /** Sends a message to one app, if it is still connected. */
    boolean sendTo(String id, String message) {
        for (WebSocket connection : getConnections()) {
            if (connection.getAttachment() instanceof App app && app.id().equals(id) && connection.isOpen()) {
                connection.send(message);
                return true;
            }
        }
        return false;
    }

    private static String host(WebSocket connection) {
        InetSocketAddress remote = connection.getRemoteSocketAddress();
        return remote == null ? "" : remote.getAddress().getHostAddress();
    }

    @Override
    public ServerHandshakeBuilder onWebsocketHandshakeReceivedAsServer(WebSocket connection, Draft draft,
            ClientHandshake request) throws InvalidDataException {
        // Web pages cannot set this header, so they get no further.
        String nonce = request.getFieldValue("X-Reqo-Nonce");
        if (!NONCE.matcher(nonce).matches()) {
            throw new InvalidDataException(CloseFrame.POLICY_VALIDATION, "Not an app");
        }
        ServerHandshakeBuilder response = super.onWebsocketHandshakeReceivedAsServer(connection, draft, request);
        response.put("X-Reqo-Proof", pairing.prove("computer:" + nonce + ":" + fingerprint));
        return response;
    }

    @Override
    public void onOpen(WebSocket connection, ClientHandshake request) {}

    @Override
    public void onMessage(WebSocket connection, String message) {
        App app = connection.getAttachment();
        if (app == null) {
            introduce(connection, message);
            return;
        }
        try {
            if (message.startsWith("{\"type\":\"frame\"")) {
                Frame frame = frames.<Frame>readValue(message).checked();
                if (frame != null) {
                    store.addFrame(app.id(), frame);
                }
                return;
            }
            store.add(app.name(), app.id(), json.readValue(message));
        } catch (JacksonException e) {
            // Without the cause, which would quote the captured data.
            log.warn("Ignored a captured call that could not be read");
        }
    }

    private void introduce(WebSocket connection, String message) {
        Matcher matcher = INTRODUCTION.matcher(message);
        byte[] expected = pairing.prove("app:" + fingerprint).getBytes(StandardCharsets.US_ASCII);
        if (matcher.matches() && MessageDigest.isEqual(expected, matcher.group(1).getBytes(StandardCharsets.US_ASCII))) {
            // An app restarts with another id, but under the same name at the same address.
            if (refused.containsKey(matcher.group(2)) || refused.containsKey(matcher.group(3) + "@" + host(connection))) {
                log.info("Turned away {} from {}, which was disconnected", matcher.group(3), host(connection));
                connection.close(CloseFrame.NORMAL, "Disconnected in Reqo");
                return;
            }
            connection.setAttachment(new App(matcher.group(2), matcher.group(3)));
            log.info("Connected {} from {}", matcher.group(3), host(connection));
            connection.send(rules.get());
        } else {
            log.warn("Refused an app from {}, which did not prove that it is paired with this computer", host(connection));
            connection.close(CloseFrame.POLICY_VALIDATION, "Not paired");
        }
    }

    @Override
    public void onClose(WebSocket connection, int code, String reason, boolean remote) {
        if (connection.getAttachment() instanceof App app) {
            log.info("Disconnected {} from {}, closed by {} ({})", app.name(), host(connection), remote ? "the app" : "Reqo", code);
        } else {
            // Before the app has proved that it is paired, such as when it gives up because this computer did not prove it.
            log.info("An app from {} left before it was connected ({}{})", host(connection), code, reason.isEmpty() ? "" : ", " + reason);
        }
    }

    @Override
    public void onError(WebSocket connection, Exception e) {
        if (connection == null && started.completeExceptionally(e)) {
            return;
        }
        log.debug("Capture connection failed", e);
        if (connection != null) {
            log.info("The connection with {} failed: {}", host(connection), e.toString());
        }
    }

    @Override
    public void onStart() {
        started.complete(null);
    }
}
