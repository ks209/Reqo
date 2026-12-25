package com.reqo.inspector;

import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.TrustManager;
import okhttp3.Dispatcher;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/**
 * The connection to one Reqo at a time, out of the computers this app was paired with. It tries the addresses they
 * were at, and over USB, by itself, and connects to a computer in the network when that one asks for it. Meanwhile it
 * keeps the latest calls. Everything here runs on a background thread of its own, so a slow
 * connection never holds up the app.
 */
final class Connection {

    private static final int MAX_WAITING_CHARS = 4_000_000;
    private static final long MIN_DELAY_MS = 1_000;
    private static final long MAX_DELAY_MS = 10_000;

    private final Computers computers;
    private final String instance = random();
    private final String name;
    private final ThreadFactory threads;
    private final ScheduledExecutorService worker;
    private final OkHttpClient client;

    // Used only on the worker.
    private final ArrayDeque<String> waiting = new ArrayDeque<>();
    private final Rules rules = new Rules();
    private final Replays replays = new Replays();
    private final java.util.concurrent.atomic.AtomicLong sockets = new java.util.concurrent.atomic.AtomicLong();
    private long waitingChars;
    private WebSocket attempt;
    private boolean attemptInvited;
    private WebSocket open;
    private List<Target> targets = Collections.emptyList(); // of this round
    private int hostIndex = -1; // in the targets
    private boolean retrying;
    private long delayMs = MIN_DELAY_MS;

    /** An address to try, with the computer that should be there. */
    private static final class Target {
        final PairingCode code;
        final String host;

        Target(PairingCode code, String host) {
            this.code = code;
            this.host = host;
        }
    }

    Connection(String appName, Computers computers) {
        this.computers = computers;
        this.name = oneLine(appName == null || appName.trim().isEmpty() ? "App" : appName) + " \u00b7 " + oneLine(device());
        this.threads = task -> {
            Thread thread = new Thread(task, "Reqo Inspector");
            thread.setDaemon(true);
            return thread;
        };
        this.worker = Executors.newSingleThreadScheduledExecutor(threads);
        AnyCertificate certificates = new AnyCertificate();
        this.client = new OkHttpClient.Builder()
                .dispatcher(new Dispatcher(
                        new ThreadPoolExecutor(0, 4, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), threads)))
                .sslSocketFactory(tls(certificates).getSocketFactory(), certificates)
                .connectTimeout(3, TimeUnit.SECONDS)
                .pingInterval(15, TimeUnit.SECONDS)
                .build();
    }

    private static SSLContext tls(TrustManager certificates) {
        try {
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, new TrustManager[] {certificates}, null);
            return context;
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("TLS is not available", e);
        }
    }

    void open() {
        worker.execute(this::tryNextHost);
        computers.listen(() -> worker.execute(this::paired));
        threads.newThread(new Beacon(computers, instance, name,
                (address, code, chosen) -> worker.execute(() -> invited(address, code, chosen)))).start();
    }

    /** A computer was just paired, by a person holding the phone, so it goes before an existing connection. */
    private void paired() {
        if (attempt != null) {
            attempt.cancel();
            attempt = null;
            attemptInvited = false;
        }
        if (open != null) {
            open.close(1000, null);
            open = null;
        }
        hostIndex = -1;
        delayMs = MIN_DELAY_MS;
        rules.clear(); // Until this computer sends its own.
        tryNextHost();
    }

    /** Sends a finished call. Writing it as JSON also happens in the background. */
    /** What the connected computer asked to do with calls. */
    Rules rules() {
        return rules;
    }

    Replays replays() {
        return replays;
    }

    /** A name for a new WebSocket of this app. */
    String nextSocket() {
        return Long.toString(sockets.incrementAndGet());
    }

    void send(CapturedCall call) {
        send(call::toJson);
    }

    /** A message made later. Android's own Supplier needs a newer version than the library supports. */
    interface Message {
        String make();
    }

    /** Sends a message, which is made on the connection's own thread. */
    void send(Message make) {
        worker.execute(() -> {
            String message = make.make();
            if (open != null && open.queueSize() < MAX_WAITING_CHARS && open.send(message)) {
                return;
            }
            waiting.add(message);
            waitingChars += message.length();
            while (waitingChars > MAX_WAITING_CHARS) {
                waitingChars -= waiting.remove().length();
            }
        });
    }

    private void invited(String address, PairingCode code, boolean chosen) {
        // The existing connection stays until the new computer has proved that it knows the code.
        if ((open == null || chosen) && !attemptInvited) {
            connect(new Target(code, address), true);
        }
    }

    private void tryNextHost() {
        if (open != null || attempt != null) {
            return;
        }
        if (hostIndex < 0) {
            targets = targets();
        }
        hostIndex++;
        if (hostIndex < targets.size()) {
            connect(targets.get(hostIndex), false);
        } else if (!retrying) {
            retrying = true;
            worker.schedule(() -> {
                retrying = false;
                hostIndex = -1;
                tryNextHost();
            }, delayMs, TimeUnit.MILLISECONDS);
            delayMs = Math.min(MAX_DELAY_MS, delayMs * 2);
        }
    }

    /** Every address of every computer, the latest one first. Read again each round, as the list changes. */
    private List<Target> targets() {
        List<Target> all = new ArrayList<>();
        for (PairingCode code : computers.codes()) {
            for (String host : code.hosts) {
                all.add(new Target(code, host));
            }
        }
        return all;
    }

    private void connect(Target target, boolean byInvitation) {
        PairingCode code = target.code;
        if (attempt != null) {
            attempt.cancel();
        }
        String nonce = random();
        // As a header, so that no web page can connect: browsers do not let them set one.
        Request request = new Request.Builder()
                .url("https://" + target.host + ":" + code.port + "/")
                .header("X-Reqo-Nonce", nonce)
                .build();
        attemptInvited = byInvitation;
        // Read here, because OkHttp leaves a certificate that no authority has signed out of its response. A verifier of its
        // own also keeps this attempt from reusing another one's connection.
        AtomicReference<String> fingerprint = new AtomicReference<>("none");
        OkHttpClient own = client.newBuilder().hostnameVerifier((name, session) -> {
            fingerprint.set(fingerprint(session));
            return true;
        }).build();
        attempt = own.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket socket, Response response) {
                String certificate = fingerprint.get();
                byte[] expected = code.prove("computer:" + nonce + ":" + certificate).getBytes();
                byte[] given = String.valueOf(response.header("X-Reqo-Proof")).getBytes();
                if (!MessageDigest.isEqual(expected, given)) {
                    socket.cancel(); // Reported as a failure.
                    return;
                }
                String introduction = code.prove("app:" + certificate) + "\n" + instance + "\n" + name;
                worker.execute(() -> opened(socket, introduction));
            }

            @Override
            public void onMessage(WebSocket socket, String text) {
                worker.execute(() -> received(socket, text));
            }

            @Override
            public void onClosing(WebSocket socket, int status, String reason) {
                socket.close(1000, null);
                worker.execute(() -> lost(socket));
            }

            @Override
            public void onFailure(WebSocket socket, Throwable cause, Response response) {
                worker.execute(() -> lost(socket));
            }
        });
    }

    private void opened(WebSocket socket, String introduction) {
        if (socket != attempt) {
            socket.cancel();
            return;
        }
        WebSocket previous = open;
        open = socket;
        attempt = null;
        attemptInvited = false;
        if (previous != null) {
            previous.close(1000, null);
        }
        hostIndex = -1;
        delayMs = MIN_DELAY_MS;
        socket.send(introduction);
        while (!waiting.isEmpty() && socket.send(waiting.peek())) {
            waitingChars -= waiting.remove().length();
        }
    }

    /** A message from the connected computer: its rules, or a call to make again. Others are ignored. */
    private void received(WebSocket socket, String text) {
        if (socket != open) {
            return;
        }
        try {
            Object read = JsonReader.read(text);
            if (read instanceof java.util.Map<?, ?>) {
                java.util.Map<?, ?> message = (java.util.Map<?, ?>) read;
                if ("rules".equals(message.get("type"))) {
                    rules.replace(message.get("rules"));
                } else if ("replay".equals(message.get("type")) && message.get("ref") instanceof String) {
                    replays.replay((String) message.get("ref"));
                }
            }
        } catch (IllegalArgumentException notJson) {
            // From a newer Reqo, perhaps.
        }
    }

    private void lost(WebSocket socket) {
        if (socket == attempt) {
            attempt = null;
            attemptInvited = false;
        } else if (socket == open) {
            open = null;
            rules.clear();
        } else {
            return; // Reported already, or replaced.
        }
        tryNextHost();
    }

    /** The fingerprint of the certificate this very connection uses, so that nobody can pass on another one's proof. */
    private static String fingerprint(SSLSession session) {
        try {
            byte[] certificate = session.getPeerCertificates()[0].getEncoded();
            return PairingCode.hex(MessageDigest.getInstance("SHA-256").digest(certificate));
        } catch (GeneralSecurityException | SSLPeerUnverifiedException e) {
            return "none";
        }
    }

    private static String random() {
        byte[] bytes = new byte[16];
        new SecureRandom().nextBytes(bytes);
        return PairingCode.hex(bytes);
    }

    private static String oneLine(String text) {
        String line = text.replaceAll("\\s+", " ").trim();
        return line.length() > 40 ? line.substring(0, 40) : line;
    }

    /** The model of the phone. Elsewhere, the operating system. */
    private static String device() {
        try {
            return String.valueOf(Class.forName("android.os.Build").getField("MODEL").get(null));
        } catch (ReflectiveOperationException e) {
            return System.getProperty("os.name", "Java");
        }
    }
}
