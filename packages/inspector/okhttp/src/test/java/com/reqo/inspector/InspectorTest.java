package com.reqo.inspector;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import okhttp3.CertificatePinner;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okhttp3.mockwebserver.SocketPolicy;
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;
import okio.BufferedSink;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Runs calls of an app to an HTTPS server with a pinned certificate, with a stand-in for Reqo beside it. */
public class InspectorTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";
    private static final String CODE = "reqo:1:1:" + SECRET;
    private static final MediaType JSON = MediaType.parse("application/json");

    private final HeldCertificate certificate =
            new HeldCertificate.Builder().addSubjectAlternativeName("localhost").build();
    private final HandshakeCertificates serverTls =
            new HandshakeCertificates.Builder().heldCertificate(certificate).build();
    private final BlockingQueue<String> messages = new LinkedBlockingQueue<>();
    private final BlockingQueue<String> introductions = new LinkedBlockingQueue<>();
    /** The computer's end of each connection, to send to the app. */
    private final BlockingQueue<WebSocket> sockets = new LinkedBlockingQueue<>();
    private final MockWebServer api = new MockWebServer();
    private MockWebServer desktop;

    @Before
    public void start() throws Exception {
        api.useHttps(serverTls.sslSocketFactory(), false);
        api.start();
        desktop = desktop(0);
    }

    @After
    public void stop() throws IOException {
        api.shutdown();
        desktop.shutdown();
    }

    private MockWebServer desktop(int port) throws Exception {
        return desktop("127.0.0.1", port, CODE, messages);
    }

    /** A computer with the given code. Its messages start with the app's introduction. */
    private MockWebServer desktop(String address, int port, String code, BlockingQueue<String> received) throws Exception {
        String print = PairingCode.hex(
                MessageDigest.getInstance("SHA-256").digest(certificate.certificate().getEncoded()));
        PairingCode known = PairingCode.parse(code);
        MockWebServer server = new MockWebServer();
        server.useHttps(serverTls.sslSocketFactory(), false);
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                return new MockResponse().withWebSocketUpgrade(new WebSocketListener() {
                    @Override
                    public void onMessage(WebSocket socket, String text) {
                        if (text.startsWith(known.prove("app:" + print))) {
                            introductions.add(text);
                            sockets.add(socket);
                        } else {
                            received.add(text);
                        }
                    }

                    @Override
                    public void onClosing(WebSocket socket, int status, String reason) {
                        socket.close(status, null);
                    }
                }).setHeader("X-Reqo-Proof",
                        known.prove("computer:" + request.getHeader("X-Reqo-Nonce") + ":" + print));
            }
        });
        server.start(InetAddress.getByName(address), port);
        return server;
    }

    private static String code(int port) {
        return CODE.replace(":1:1:", ":1:" + port + ":");
    }

    /** Asks the app for a connection, from the given address. */
    private static void invite(int port, String word, String from, String code) throws IOException {
        byte[] text = ("REQO+ " + PairingCode.parse(code).id() + " " + word).getBytes(StandardCharsets.UTF_8);
        try (DatagramSocket computer = new DatagramSocket(0, InetAddress.getByName(from))) {
            for (int i = 1; i <= Beacon.PORTS; i++) {
                computer.send(new DatagramPacket(text, text.length, InetAddress.getByName("127.0.0.1"), port + i));
            }
        }
    }

    private OkHttpClient app(String code) {
        return app(Reqo.interceptor("Caf\u00e9 app", code, true));
    }

    private OkHttpClient app(okhttp3.Interceptor interceptor) {
        HandshakeCertificates trusted =
                new HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate()).build();
        return new OkHttpClient.Builder()
                .sslSocketFactory(trusted.sslSocketFactory(), trusted.trustManager())
                .certificatePinner(new CertificatePinner.Builder()
                        .add("localhost", CertificatePinner.pin(certificate.certificate()))
                        .build())
                .addInterceptor(interceptor)
                .build();
    }

    private Request.Builder request(String path) {
        return new Request.Builder().url("https://localhost:" + api.getPort() + path);
    }

    private String nextMessage() throws InterruptedException {
        String message = messages.poll(10, TimeUnit.SECONDS);
        assertTrue("nothing was captured", message != null);
        return message;
    }

    private static void assertContains(String text, String part) {
        assertTrue(text, text.contains(part));
    }

    @Test
    public void capturesPinnedHttpsCalls() throws Exception {
        api.enqueue(new MockResponse().setResponseCode(201).setBody("{\"id\":\"\u00e9 \ud83d\ude00\"}")
                .setHeader("Content-Type", "application/json").setHeader("X-Trace", "7"));
        Request request = request("/orders?a=1").header("Authorization", "Bearer abc")
                .post(RequestBody.create("{\"item\":\"tea\"}", JSON)).build();

        try (Response response = app(code(desktop.getPort())).newCall(request).execute()) {
            assertEquals("{\"id\":\"\u00e9 \ud83d\ude00\"}", response.body().string());
        }
        assertEquals("{\"item\":\"tea\"}", api.takeRequest().getBody().readUtf8());

        String message = nextMessage();
        assertContains(message, "\"method\":\"POST\"");
        assertContains(message, "/orders?a=1\"");
        assertContains(message, "{\"name\":\"Authorization\",\"value\":\"Bearer abc\"}");
        assertContains(message, "\"text\":\"{\\\"item\\\":\\\"tea\\\"}\",\"sizeBytes\":14,\"truncated\":false");
        assertContains(message, "\"status\":201");
        assertContains(message, "{\"name\":\"x-trace\",\"value\":\"7\"}");
        assertContains(message, "\u00e9 \\ud83d\\ude00");
        assertContains(message, "\"error\":null");

        String introduction = introductions.poll(5, TimeUnit.SECONDS);
        assertTrue(introduction, introduction.endsWith("\nCaf\u00e9 app \u00b7 " + System.getProperty("os.name")));
        assertFalse(String.valueOf(desktop.takeRequest().getHeaders()).contains(SECRET));
    }

    /** Sends rules from the computer, and waits until the app has them: a call that the last rule mocks is captured. */
    private void sendRules(OkHttpClient app, WebSocket computer, String rules) throws Exception {
        String probe = "{\"label\":\"probe\",\"urlContains\":\"/probe\",\"outcome\":\"mock\",\"status\":204}";
        computer.send("{\"type\":\"rules\",\"rules\":[" + rules + (rules.isEmpty() ? "" : ",") + probe + "]}");
        for (int i = 0; i < 50; i++) {
            int status = 0;
            // Nothing listens there, so until the rule holds the call fails.
            try (Response response = app.newCall(new Request.Builder().url("https://localhost:1/probe").build()).execute()) {
                status = response.code();
            } catch (IOException refused) {
                // Not yet.
            }
            nextMessage();
            if (status == 204) {
                return;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("the app did not get the rules");
    }

    @Test
    public void answersSlowsAndFailsCallsAsTheComputerSays() throws Exception {
        OkHttpClient app = app(code(desktop.getPort()));
        api.enqueue(new MockResponse().setBody("real"));
        try (Response response = app.newCall(request("/first").build()).execute()) {
            assertEquals("real", response.body().string());
        }
        nextMessage();
        WebSocket computer = sockets.poll(10, TimeUnit.SECONDS);
        sendRules(app, computer, "{\"label\":\"Mocked\",\"method\":\"post\",\"urlContains\":\"/orders\",\"outcome\":\"mock\","
                + "\"status\":503,\"contentType\":\"application/json\",\"body\":\"{\\\"down\\\":true}\",\"delayMs\":300},"
                + "{\"label\":\"Offline\",\"urlContains\":\"/offline\",\"outcome\":\"fail\",\"failure\":\"offline\"},"
                + "{\"label\":\"Slow\",\"urlContains\":\"/slow\",\"bytesPerSecond\":4000}");

        long start = System.nanoTime();
        Request order = request("/orders").post(RequestBody.create("{\"item\":\"tea\"}", JSON)).build();
        try (Response response = app.newCall(order).execute()) {
            assertEquals(503, response.code());
            assertEquals("Service Unavailable", response.message());
            assertEquals("{\"down\":true}", response.body().string());
            assertEquals("application/json", response.header("Content-Type"));
        }
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start) >= 300);
        String mocked = nextMessage();
        assertContains(mocked, "\"text\":\"{\\\"item\\\":\\\"tea\\\"}\"");
        assertContains(mocked, "\"status\":503");
        assertContains(mocked, "\"rule\":\"Mocked\"");
        // A GET to the same address is not the rule's.
        api.enqueue(new MockResponse().setBody("real"));
        try (Response response = app.newCall(request("/orders").build()).execute()) {
            assertEquals("real", response.body().string());
        }
        assertContains(nextMessage(), "\"rule\":null");

        try {
            app.newCall(request("/offline").build()).execute().close();
            throw new AssertionError("it did not fail");
        } catch (java.net.UnknownHostException e) {
            assertContains(e.getMessage(), "made up by Reqo");
        }
        assertContains(nextMessage(), "\"rule\":\"Offline\"");

        api.enqueue(new MockResponse().setBody(new String(new char[8000]).replace('\0', 'x')));
        start = System.nanoTime();
        try (Response response = app.newCall(request("/slow").build()).execute()) {
            assertEquals(8000, response.body().string().length());
        }
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start) >= 1000);
        assertContains(nextMessage(), "\"sizeBytes\":8000");

        // Once the computer is gone, so are its rules.
        computer.close(1000, null);
        Thread.sleep(500);
        api.enqueue(new MockResponse().setBody("real again"));
        try (Response response = app.newCall(request("/orders").post(RequestBody.create("{}", JSON)).build()).execute()) {
            assertEquals("real again", response.body().string());
        }
    }

    @Test
    public void makesACallAgainWhenTheComputerAsks() throws Exception {
        OkHttpClient app = app(code(desktop.getPort()));
        api.enqueue(new MockResponse().setBody("first"));
        try (Response response = app.newCall(request("/again").header("X-A", "1")
                .post(RequestBody.create("{\"n\":1}", JSON)).build()).execute()) {
            assertEquals("first", response.body().string());
        }
        String first = nextMessage();
        assertContains(first, "\"replayed\":false");
        String ref = first.replaceAll(".*\"ref\":\"([^\"]+)\".*", "$1");
        api.takeRequest();

        api.enqueue(new MockResponse().setBody("second"));
        sockets.poll(10, TimeUnit.SECONDS).send("{\"type\":\"replay\",\"ref\":\"" + ref + "\"}");
        RecordedRequest again = api.takeRequest(10, TimeUnit.SECONDS);
        assertEquals("/again", again.getPath());
        assertEquals("1", again.getHeader("X-A"));
        assertEquals("{\"n\":1}", again.getBody().readUtf8());
        String replayed = nextMessage();
        assertContains(replayed, "\"replayed\":true");
        assertContains(replayed, "\"text\":\"second\"");
        assertFalse(replayed.contains("\"ref\":\"" + ref + "\""));
    }

    @Test
    public void capturesTheMessagesOfAWebSocket() throws Exception {
        api.enqueue(new MockResponse().withWebSocketUpgrade(new WebSocketListener() {
            @Override
            public void onMessage(WebSocket socket, String text) {
                socket.send("echo " + text);
                if (text.equals("bye")) {
                    socket.close(1000, "done");
                }
            }

            @Override
            public void onClosing(WebSocket socket, int code, String reason) {
                socket.close(code, null);
            }
        }));
        OkHttpClient app = app(code(desktop.getPort()));
        BlockingQueue<String> heard = new LinkedBlockingQueue<>();
        WebSocket socket = Reqo.newWebSocket(app, request("/live").build(), new WebSocketListener() {
            @Override
            public void onOpen(WebSocket socket, Response response) {
                socket.send(okio.ByteString.of((byte) 1, (byte) 2)); // from the listener, with the socket it got
            }

            @Override
            public void onMessage(WebSocket socket, String text) {
                heard.add(text);
            }

            @Override
            public void onClosing(WebSocket socket, int code, String reason) {
                socket.close(code, null);
            }

            @Override
            public void onClosed(WebSocket socket, int code, String reason) {
                heard.add("closed " + code);
            }
        });
        assertTrue(socket.send("hi"));
        assertEquals("echo hi", heard.poll(10, TimeUnit.SECONDS));
        socket.send("bye");
        assertEquals("echo bye", heard.poll(10, TimeUnit.SECONDS));
        assertEquals("closed 1000", heard.poll(10, TimeUnit.SECONDS));

        List<String> captured = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            captured.add(nextMessage());
        }
        String handshake = captured.stream().filter(text -> text.contains("\"status\":101")).findFirst().orElse("");
        assertContains(handshake, "/live\"");
        String socketId = handshake.replaceAll(".*\"socket\":\"([^\"]+)\".*", "$1");
        assertFalse(socketId, socketId.contains("{"));
        List<String> frames = new ArrayList<>();
        for (String text : captured) {
            if (text.startsWith("{\"type\":\"frame\"")) {
                assertContains(text, "\"socket\":\"" + socketId + "\"");
                frames.add(text.replaceAll(".*\"direction\":\"([a-z]+)\".*?\"text\":(null|\"[^\"]*\").*", "$1 $2"));
            }
        }
        assertTrue(frames.toString(), frames.contains("sent \"hi\""));
        assertTrue(frames.toString(), frames.contains("received \"echo hi\""));
        assertTrue(frames.toString(), frames.contains("sent null")); // the bytes, as base64
        assertTrue(frames.toString(), frames.contains("closed \"1000 done\""));
        assertTrue(captured.stream().anyMatch(text -> text.contains("\"base64\":\"AQI=\"")));
    }

    @Test
    public void opensPlainWebSocketsWithoutReqo() throws Exception {
        api.enqueue(new MockResponse().withWebSocketUpgrade(new WebSocketListener() {}));
        OkHttpClient plain = app(Reqo.interceptor("Off", false));
        BlockingQueue<WebSocket> opened = new LinkedBlockingQueue<>();
        WebSocket socket = Reqo.newWebSocket(plain, request("/live").build(), new WebSocketListener() {
            @Override
            public void onOpen(WebSocket socket, Response response) {
                opened.add(socket);
            }
        });
        assertTrue(opened.poll(10, TimeUnit.SECONDS) == socket);
        assertFalse(socket instanceof SocketCapture);
        socket.cancel();
    }

    private static final io.grpc.MethodDescriptor.Marshaller<String> TEXT = new io.grpc.MethodDescriptor.Marshaller<String>() {
        @Override
        public java.io.InputStream stream(String value) {
            return new java.io.ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8));
        }

        @Override
        public String parse(java.io.InputStream stream) {
            try {
                return new okio.Buffer().readFrom(stream).readUtf8();
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        }
    };

    @Test
    public void capturesGrpcCalls() throws Exception {
        io.grpc.MethodDescriptor<String, String> get = io.grpc.MethodDescriptor.<String, String>newBuilder()
                .setType(io.grpc.MethodDescriptor.MethodType.UNARY)
                .setFullMethodName("shop.Orders/Get")
                .setRequestMarshaller(TEXT)
                .setResponseMarshaller(TEXT)
                .build();
        io.grpc.ServerServiceDefinition orders = io.grpc.ServerServiceDefinition.builder("shop.Orders")
                .addMethod(get, io.grpc.stub.ServerCalls.asyncUnaryCall((order, reply) -> {
                    if (order.equals("missing")) {
                        reply.onError(io.grpc.Status.NOT_FOUND.withDescription("No such order").asRuntimeException());
                    } else {
                        reply.onNext("order " + order);
                        reply.onCompleted();
                    }
                }))
                .build();
        String name = "orders-" + System.nanoTime();
        io.grpc.Server server = io.grpc.inprocess.InProcessServerBuilder.forName(name).addService(orders).build().start();
        Connection connection = connection(code(desktop.getPort()));
        io.grpc.ManagedChannel channel = io.grpc.inprocess.InProcessChannelBuilder.forName(name)
                .intercept(new GrpcCapture(connection))
                .build();
        try {
            io.grpc.Metadata.Key<String> key = io.grpc.Metadata.Key.of("x-user", io.grpc.Metadata.ASCII_STRING_MARSHALLER);
            io.grpc.Metadata extra = new io.grpc.Metadata();
            extra.put(key, "dana");
            io.grpc.Channel withUser = io.grpc.ClientInterceptors.intercept(channel,
                    io.grpc.stub.MetadataUtils.newAttachHeadersInterceptor(extra));
            assertEquals("order 7", io.grpc.stub.ClientCalls.blockingUnaryCall(withUser, get, io.grpc.CallOptions.DEFAULT, "7"));
            String ok = nextMessage();
            assertContains(ok, "\"method\":\"GRPC\"");
            assertContains(ok, "\"url\":\"grpc://localhost/shop.Orders/Get\"");
            assertContains(ok, "{\"name\":\"x-user\",\"value\":\"dana\"}");
            assertContains(ok, "\"text\":\"7\"");
            assertContains(ok, "\"status\":200,\"reason\":\"OK\"");
            assertContains(ok, "{\"name\":\"grpc-status\",\"value\":\"0\"}");
            assertContains(ok, "\"text\":\"order 7\"");

            try {
                io.grpc.stub.ClientCalls.blockingUnaryCall(channel, get, io.grpc.CallOptions.DEFAULT, "missing");
                throw new AssertionError("it did not fail");
            } catch (io.grpc.StatusRuntimeException e) {
                assertEquals(io.grpc.Status.Code.NOT_FOUND, e.getStatus().getCode());
            }
            String missing = nextMessage();
            assertContains(missing, "\"status\":404,\"reason\":\"NOT_FOUND\"");
            assertContains(missing, "{\"name\":\"grpc-message\",\"value\":\"No such order\"}");
            assertContains(missing, "\"error\":null");
        } finally {
            channel.shutdownNow();
            server.shutdownNow();
        }
        // The server is gone, so the call fails here before any answer.
        io.grpc.ManagedChannel nowhere = io.grpc.inprocess.InProcessChannelBuilder.forName(name)
                .intercept(new GrpcCapture(connection))
                .build();
        try {
            io.grpc.stub.ClientCalls.blockingUnaryCall(nowhere, get, io.grpc.CallOptions.DEFAULT, "7");
            throw new AssertionError("it did not fail");
        } catch (io.grpc.StatusRuntimeException e) {
            assertEquals(io.grpc.Status.Code.UNAVAILABLE, e.getStatus().getCode());
        } finally {
            nowhere.shutdownNow();
        }
        String failed = nextMessage();
        assertContains(failed, "\"error\":\"UNAVAILABLE");
        assertFalse(failed, failed.contains("\"status\":"));
        assertEquals(new GrpcCapture(connection).getClass(),
                ReqoGrpc.interceptor("Shop", true).getClass());
        assertFalse(ReqoGrpc.interceptor("Shop", false) instanceof GrpcCapture);
    }

    @Test
    public void readsJson() {
        java.util.Map<String, Object> expected = new java.util.LinkedHashMap<>();
        expected.put("a", java.util.Arrays.asList(1.0, true, "\u00e9\n"));
        expected.put("b", new java.util.LinkedHashMap<>());
        assertEquals(expected,
                JsonReader.read(" {\"a\":[1, true, \"\\u00e9\\n\"], \"b\":{}} "));
        for (String wrong : new String[] {"{", "[1,]", "{\"a\" 1}", "\"open", "1 2", new String(new char[30]).replace('\0', '[') + new String(new char[30]).replace('\0', ']')}) {
            try {
                JsonReader.read(wrong);
                throw new AssertionError(wrong);
            } catch (IllegalArgumentException notJson) {
                // Not JSON.
            }
        }
    }

    @Test
    public void leavesOutBinaryAndCutsLongBodies() throws Exception {
        OkHttpClient app = app(code(desktop.getPort()));
        byte[] image = {(byte) 0x89, 'P', 'N', 'G', 0, 1, 2};
        char[] chars = new char[CapturedBody.MAX_BYTES];
        java.util.Arrays.fill(chars, '\u00e9'); // two bytes each, and the cut falls between characters or inside one
        String large = "x" + new String(chars);
        api.enqueue(new MockResponse().setHeader("Content-Type", "image/png").setBody(new okio.Buffer().write(image)));
        api.enqueue(new MockResponse().setBody(new okio.Buffer().write(image)));
        api.enqueue(new MockResponse().setBody(large));

        assertEquals(7, app.newCall(request("/image").build()).execute().body().bytes().length);
        assertContains(nextMessage(), "\"text\":null,\"sizeBytes\":7,\"truncated\":false,\"base64\":\"iVBORwABAg==\"");
        // Binary that is not an image is left out.
        assertEquals(7, app.newCall(request("/binary").build()).execute().body().bytes().length);
        String binary = nextMessage();
        assertContains(binary, "\"text\":null,\"sizeBytes\":7");
        assertEquals(-1, binary.indexOf("base64"));
        assertEquals(large, app.newCall(request("/large").build()).execute().body().string());
        String message = nextMessage();
        assertContains(message, "\"sizeBytes\":" + (2 * chars.length + 1) + ",\"truncated\":true");
        assertContains(message, "\"text\":\"x\u00e9\u00e9");
    }

    @Test
    public void reportsFailuresAndPassesThemOn() throws Exception {
        OkHttpClient app = app(code(desktop.getPort())).newBuilder().retryOnConnectionFailure(false).build();
        api.enqueue(new MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST));
        assertThrows(IOException.class, () -> app.newCall(request("/broken").build()).execute());
        String message = nextMessage();
        assertContains(message, "/broken");
        assertFalse(message, message.contains("\"error\":null"));
        assertFalse(message, message.contains("\"status\""));

        api.enqueue(new MockResponse().setBody("half of it").setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY));
        assertThrows(IOException.class, () -> app.newCall(request("/half").build()).execute().body().string());
        assertFalse(nextMessage().contains("\"error\":null"));
    }

    @Test
    public void streamsWithoutWaitingForTheEnd() throws Exception {
        api.enqueue(new MockResponse().setBody("first\nsecond\n").throttleBody(6, 2, TimeUnit.SECONDS));
        try (Response response = app(code(desktop.getPort())).newCall(request("/stream").build()).execute()) {
            long start = System.nanoTime();
            assertEquals("first", response.body().source().readUtf8Line());
            assertTrue(System.nanoTime() - start < TimeUnit.MILLISECONDS.toNanos(1500));
            assertNull(messages.peek());
        }
        assertContains(nextMessage(), "first");
    }

    @Test
    public void sendsAOneShotBodyOnce() throws Exception {
        api.enqueue(new MockResponse());
        int[] writes = {0};
        RequestBody once = new RequestBody() {
            @Override
            public MediaType contentType() {
                return JSON;
            }

            @Override
            public boolean isOneShot() {
                return true;
            }

            @Override
            public void writeTo(BufferedSink sink) throws IOException {
                writes[0]++;
                sink.writeUtf8("[1]");
            }
        };
        app(code(desktop.getPort())).newCall(request("/once").post(once).build()).execute().close();
        assertEquals(1, writes[0]);
        assertContains(nextMessage(), "\"text\":\"[1]\"");
    }

    @Test
    public void worksWithoutReqoAndDeliversOnceItOpens() throws Exception {
        int port = desktop.getPort();
        desktop.shutdown();
        OkHttpClient app = app(code(port));
        api.enqueue(new MockResponse().setBody("ok"));
        long start = System.nanoTime();
        assertEquals("ok", app.newCall(request("/early").build()).execute().body().string());
        assertTrue(System.nanoTime() - start < TimeUnit.SECONDS.toNanos(2));

        desktop = desktop(port);
        assertContains(nextMessage(), "/early");

        desktop.shutdown(); // and once more after it was connected
        desktop = desktop(port);
        api.enqueue(new MockResponse().setBody("ok"));
        Thread.sleep(500);
        assertEquals("ok", app.newCall(request("/late").build()).execute().body().string());
        assertContains(nextMessage(), "/late");
    }

    @Test
    public void triesTheAddressesInTheCode() throws Exception {
        int port = desktop.getPort();
        desktop.shutdown();
        desktop = desktop("127.0.0.2", port, CODE, messages);
        api.enqueue(new MockResponse().setBody("ok"));
        app(code(port) + ":127.0.0.3,127.0.0.2").newCall(request("/fixed").build()).execute().close();
        assertContains(nextMessage(), "/fixed");
    }

    @Test
    public void connectsToTheComputerThatAsks() throws Exception {
        int port = desktop.getPort();
        desktop.shutdown();
        BlockingQueue<String> second = new LinkedBlockingQueue<>();
        BlockingQueue<String> stranger = new LinkedBlockingQueue<>();
        String otherCode = code(port).replace('a', 'b');
        OkHttpClient app = app(code(port));
        for (int i = 0; i < 4; i++) {
            api.enqueue(new MockResponse().setBody("ok"));
        }
        desktop = desktop("127.0.0.2", port, CODE, messages);
        try (MockWebServer two = desktop("127.0.0.3", port, CODE, second);
                MockWebServer three = desktop("127.0.0.4", port, otherCode, stranger)) {
            app.newCall(request("/1").build()).execute().close();
            Thread.sleep(500); // until the app listens
            assertNull(messages.peek());

            invite(port, "auto", "127.0.0.2", code(port));
            assertContains(nextMessage(), "/1");

            // A connected app moves only when a person asks for it, and never to someone without the code.
            invite(port, "auto", "127.0.0.3", code(port));
            invite(port, "now", "127.0.0.4", otherCode);
            invite(port, "now", "127.0.0.4", code(port));
            assertTrue(three.takeRequest(5, TimeUnit.SECONDS) != null);
            assertEquals(0, two.getRequestCount());
            Thread.sleep(500); // until the app has turned it down
            app.newCall(request("/2").build()).execute().close();
            assertContains(nextMessage(), "/2");

            invite(port, "now", "127.0.0.3", code(port));
            assertTrue(two.takeRequest(5, TimeUnit.SECONDS) != null);
            Thread.sleep(500);
            app.newCall(request("/3").build()).execute().close();
            assertContains(String.valueOf(second.poll(5, TimeUnit.SECONDS)), "/3");
            assertNull(messages.peek());
            assertNull(stranger.peek());
        }
    }

    @Test
    public void sendsNothingWithoutProofOfTheCode() throws Exception {
        int port = desktop.getPort();
        desktop.shutdown();
        desktop = desktop("127.0.0.1", port, CODE.replace('a', 'b'), messages);
        OkHttpClient app = app(code(port));
        api.enqueue(new MockResponse().setBody("ok"));
        assertEquals("ok", app.newCall(request("/secret").build()).execute().body().string());
        assertNull(messages.poll(2, TimeUnit.SECONDS));
        assertTrue(desktop.getRequestCount() > 0);
        assertNull(introductions.peek());
    }

    @Test
    public void doesNothingInReleaseBuilds() throws Exception {
        OkHttpClient app = app(Reqo.interceptor("Release app", code(desktop.getPort()), false));
        api.enqueue(new MockResponse().setBody("ok"));
        assertEquals("ok", app.newCall(request("/release").build()).execute().body().string());
        api.enqueue(new MockResponse().setBody("ok"));
        assertEquals("ok", app(Reqo.interceptor("Release app", false)).newCall(request("/release").build()).execute()
                .body().string());
        assertNull(messages.poll(2, TimeUnit.SECONDS));
        assertEquals(0, desktop.getRequestCount());
    }

    @Test
    public void sendsToAComputerOncePairedWithIt() throws Exception {
        int port = desktop.getPort();
        desktop.shutdown();
        // A secret of its own, because this connection stays for the other tests, which must not reach it.
        String own = code(port).replace('a', 'c');
        desktop = desktop("127.0.0.2", port, own, messages);
        OkHttpClient app = app(Reqo.interceptor("Paired app", true));
        api.enqueue(new MockResponse().setBody("ok"));
        app.newCall(request("/before").build()).execute().close();
        assertNull(messages.poll(1, TimeUnit.SECONDS));

        // As the pairing screen does, with the code in Reqo's QR code.
        Computers.onThisPhone().add(PairingCode.parse(own + ":127.0.0.2"));
        assertContains(nextMessage(), "/before");
        assertTrue(introductions.poll(5, TimeUnit.SECONDS).endsWith("\nPaired app \u00b7 " + System.getProperty("os.name")));
    }

    @Test
    public void keepsTheLatestComputersFirst() {
        String[] kept = {null};
        Computers.Storage storage = new Computers.Storage() {
            @Override
            public String read() {
                return kept[0];
            }

            @Override
            public void write(String text) {
                kept[0] = text;
            }
        };
        Computers computers = new Computers(storage);
        assertTrue(computers.codes().isEmpty()); // not readable yet
        kept[0] = code(1000) + "\nnot a code\n";
        assertEquals(1, computers.codes().size());

        for (int i = 0; i < Computers.MAX + 1; i++) {
            computers.add(PairingCode.parse(code(1000).replace(SECRET, SECRET.substring(1) + i)));
        }
        assertEquals(Computers.MAX, computers.codes().size());
        assertEquals(code(1000).replace(SECRET, SECRET.substring(1) + Computers.MAX), computers.codes().get(0).text);

        // Pairing again with a computer takes its new addresses, in first place.
        int[] told = {0};
        computers.listen(() -> told[0]++);
        computers.add(PairingCode.parse(code(1000).replace(SECRET, SECRET.substring(1) + 2) + ":10.0.0.5"));
        assertEquals(1, told[0]);
        assertEquals(Computers.MAX, computers.codes().size());
        assertEquals("10.0.0.5", computers.codes().get(0).hosts.get(1));
        assertEquals(computers.codes().size(), new Computers(storage).codes().size());
        assertTrue(kept[0].startsWith(computers.codes().get(0).text + "\n"));
    }

    /** A Volley request, as an app makes one. */
    private static com.android.volley.Request<String> volleyRequest(int method, String url, String body) {
        return new com.android.volley.Request<String>(method, url) {
            @Override
            public java.util.Map<String, String> getHeaders() {
                return java.util.Collections.singletonMap("Authorization", "Bearer v");
            }

            @Override
            public String getBodyContentType() {
                return "application/json; charset=utf-8";
            }

            @Override
            public byte[] getBody() {
                return body == null ? null : body.getBytes(StandardCharsets.UTF_8);
            }
        };
    }

    private Connection connection(String code) {
        Connection connection = new Connection("Volley app", Computers.of(PairingCode.parse(code)));
        connection.open();
        return connection;
    }

    @Test
    public void capturesVolleyCallsAsVolleyReadsThem() throws Exception {
        String[] asked = {null};
        com.android.volley.toolbox.BaseHttpStack server = new com.android.volley.toolbox.BaseHttpStack() {
            @Override
            public com.android.volley.toolbox.HttpResponse executeRequest(com.android.volley.Request<?> request,
                    java.util.Map<String, String> additionalHeaders) {
                asked[0] = request.getUrl() + " " + additionalHeaders;
                byte[] answer = "{\"caf\u00e9\":1}".getBytes(StandardCharsets.UTF_8);
                return new com.android.volley.toolbox.HttpResponse(201, java.util.Arrays.asList(
                        new com.android.volley.Header("Content-Type", "application/json"),
                        new com.android.volley.Header("X-Trace", "7")), answer.length,
                        new java.io.ByteArrayInputStream(answer));
            }
        };
        com.android.volley.toolbox.BaseHttpStack stack = new VolleyCapture(server, connection(code(desktop.getPort())));
        com.android.volley.toolbox.HttpResponse response = stack.executeRequest(
                volleyRequest(com.android.volley.Request.Method.POST, "https://api.test/orders?a=1", "{\"item\":\"tea\"}"),
                java.util.Collections.singletonMap("If-None-Match", "x"));
        assertEquals("https://api.test/orders?a=1 {If-None-Match=x}", asked[0]);
        assertEquals(201, response.getStatusCode());
        assertNull(messages.poll(500, TimeUnit.MILLISECONDS)); // not before Volley has read it
        try (java.io.InputStream content = response.getContent()) {
            assertEquals("{\"caf\u00e9\":1}", new String(okio.Okio.buffer(okio.Okio.source(content)).readByteArray(),
                    StandardCharsets.UTF_8));
        }

        String message = nextMessage();
        assertContains(message, "\"method\":\"POST\",\"url\":\"https://api.test/orders?a=1\"");
        assertContains(message, "{\"name\":\"Authorization\",\"value\":\"Bearer v\"}");
        assertContains(message, "{\"name\":\"If-None-Match\",\"value\":\"x\"}");
        assertContains(message, "\"contentType\":\"application/json; charset=utf-8\",\"text\":\"{\\\"item\\\":\\\"tea\\\"}\"");
        assertContains(message, "\"status\":201");
        assertContains(message, "{\"name\":\"X-Trace\",\"value\":\"7\"}");
        assertContains(message, "\"text\":\"{\\\"caf\u00e9\\\":1}\"");
        assertContains(message, "\"error\":null");
    }

    @Test
    public void reportsVolleyFailuresAndPassesThemOn() throws Exception {
        com.android.volley.toolbox.BaseHttpStack broken = new com.android.volley.toolbox.BaseHttpStack() {
            @Override
            public com.android.volley.toolbox.HttpResponse executeRequest(com.android.volley.Request<?> request,
                    java.util.Map<String, String> additionalHeaders) throws IOException {
                throw new java.net.SocketTimeoutException("timeout");
            }
        };
        com.android.volley.toolbox.BaseHttpStack stack = new VolleyCapture(broken, connection(code(desktop.getPort())));
        assertThrows(java.net.SocketTimeoutException.class, () -> stack.executeRequest(
                volleyRequest(com.android.volley.Request.Method.DEPRECATED_GET_OR_POST, "https://api.test/slow", null),
                java.util.Collections.emptyMap()));
        String message = nextMessage();
        assertContains(message, "\"method\":\"GET\"");
        assertContains(message, "\"error\":\"SocketTimeoutException: timeout\"");
        assertFalse(message, message.contains("\"status\""));
        assertTrue(ReqoVolley.stack("Release app", broken, false) == broken);
    }

    @Test
    public void capturesOffAndroidWithoutBeingTold() {
        assertTrue(Reqo.isDebuggable());
    }

    @Test
    public void acceptsEarlierCodes() {
        String print = SECRET + SECRET;
        assertEquals(PairingCode.parse(code(47321)).id(), PairingCode.parse(code(47321) + ":" + print + ":").id());
        assertEquals(2, PairingCode.parse(code(47321) + ":" + print + ":192.168.1.2").hosts.size());
        assertEquals(1, PairingCode.parse(code(47321)).hosts.size());
    }

    @Test
    public void ignoresAnInvalidCode() throws Exception {
        for (String code : new String[] {null, "", code(65533), "reqo:2:1:" + SECRET}) {
            api.enqueue(new MockResponse().setBody("ok"));
            assertEquals("ok", app(code).newCall(request("/").build()).execute().body().string());
        }
        assertNull(messages.peek());
    }
}
