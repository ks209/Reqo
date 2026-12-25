package com.reqo.inspector;

import java.util.HashMap;
import java.util.Map;
import okhttp3.Interceptor;

/**
 * Shows the HTTP calls of this app in the Reqo desktop app. One dependency serves every build: it captures only in
 * debug builds, and in release builds it passes calls on untouched, without opening any connection.
 *
 * <p>A phone is paired once, by scanning the QR code that Reqo shows. Nothing secret goes into the app's code.
 */
public final class Reqo {

    private static final Map<String, Connection> CONNECTIONS = new HashMap<>();
    private static final String PAIRED = "";
    private static final int FLAG_DEBUGGABLE = 2; // android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE

    private Reqo() {}

    /**
     * An interceptor to add last to an {@code OkHttpClient.Builder}, with {@code addInterceptor}. It sends the calls to
     * the computers this phone was paired with, and never changes a call, also when Reqo cannot be reached.
     *
     * @param appName how Reqo names this app
     * @param enabled whether to capture, normally {@code BuildConfig.DEBUG}. When false, it does nothing at all.
     */
    public static Interceptor interceptor(String appName, boolean enabled) {
        return enabled ? new CaptureInterceptor(paired(appName)) : PassThrough.INSTANCE;
    }

    /**
     * Like {@link #interceptor(String, boolean)}, capturing only when the app is debuggable, as debug builds are.
     * Call it once the app has started, such as in {@code Application.onCreate}: if it cannot tell, it captures nothing.
     */
    public static Interceptor interceptor(String appName) {
        return interceptor(appName, isDebuggable());
    }

    /**
     * Sends the calls to the computer of a pairing code instead, for apps that cannot scan a QR code, such as the sample
     * app on a computer. Whoever has the code can see the calls, so keep it out of version control.
     *
     * @param pairingCode the code under "Try it without a phone" in Reqo. Without a valid one, nothing is captured.
     */
    public static Interceptor interceptor(String appName, String pairingCode, boolean enabled) {
        if (!enabled) {
            return PassThrough.INSTANCE;
        }
        PairingCode code = PairingCode.parse(pairingCode);
        if (code == null) {
            System.err.println("Reqo: the pairing code is not valid, so calls are not captured.");
            return PassThrough.INSTANCE;
        }
        return new CaptureInterceptor(connection(code.text, appName, Computers.of(code)));
    }

    /**
     * Opens a WebSocket like {@code client.newWebSocket(request, listener)}, and copies its messages to Reqo when the
     * client has Reqo's interceptor. Without it, as in release builds, it is just {@code client.newWebSocket}.
     *
     * @return the socket to send with. The listener gets the same one.
     */
    public static okhttp3.WebSocket newWebSocket(okhttp3.OkHttpClient client, okhttp3.Request request,
            okhttp3.WebSocketListener listener) {
        Connection connection = null;
        for (Interceptor interceptor : client.interceptors()) {
            if (interceptor instanceof CaptureInterceptor) {
                connection = ((CaptureInterceptor) interceptor).connection();
            }
        }
        if (connection == null) {
            return client.newWebSocket(request, listener);
        }
        String id = connection.nextSocket();
        SocketCapture capture = new SocketCapture(connection, id, listener);
        okhttp3.Request tagged = request.newBuilder().tag(SocketCapture.Tag.class, new SocketCapture.Tag(id)).build();
        capture.attach(client.newWebSocket(tagged, capture));
        return capture;
    }

    /** The connection to the computers this phone was paired with, which every client of the app shares. */
    static Connection paired(String appName) {
        return connection(PAIRED, appName, Computers.onThisPhone());
    }

    private static Connection connection(String key, String appName, Computers computers) {
        synchronized (CONNECTIONS) {
            Connection connection = CONNECTIONS.get(key);
            if (connection == null) {
                connection = new Connection(appName, computers);
                CONNECTIONS.put(key, connection);
                connection.open();
            }
            return connection;
        }
    }

    static boolean isAndroid() {
        try {
            Class.forName("android.os.Build");
            return true;
        } catch (ClassNotFoundException notAndroid) {
            return false;
        }
    }

    /** The app's {@code Application}, or null before it has started. */
    static Object currentApplication() {
        try {
            return Class.forName("android.app.ActivityThread").getMethod("currentApplication").invoke(null);
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            return null;
        }
    }

    /** Whether this is a debuggable Android app, or not on Android at all, like the sample app. */
    static boolean isDebuggable() {
        if (!isAndroid()) {
            return true;
        }
        Object app = currentApplication();
        if (app == null) {
            System.err.println("Reqo: the app has not started yet, so calls are not captured. "
                    + "Pass BuildConfig.DEBUG to Reqo.interceptor instead.");
            return false;
        }
        try {
            Object info = app.getClass().getMethod("getApplicationInfo").invoke(app);
            return (info.getClass().getField("flags").getInt(info) & FLAG_DEBUGGABLE) != 0;
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            System.err.println("Reqo: cannot tell whether this is a debug build, so calls are not captured. "
                    + "Pass BuildConfig.DEBUG to Reqo.interceptor instead.");
            return false;
        }
    }

    /** Passes every call on as it is. */
    private static final class PassThrough implements Interceptor {

        static final PassThrough INSTANCE = new PassThrough();

        @Override
        public okhttp3.Response intercept(Chain chain) throws java.io.IOException {
            return chain.proceed(chain.request());
        }
    }
}
