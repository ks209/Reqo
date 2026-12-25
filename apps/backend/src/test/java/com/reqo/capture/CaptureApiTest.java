package com.reqo.capture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.http.HttpMethod.DELETE;
import static org.springframework.http.HttpMethod.GET;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.HttpMethod.PUT;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.reqo.support.ApiTest;
import com.jayway.jsonpath.JsonPath;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.CompletionException;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedTrustManager;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

class CaptureApiTest extends ApiTest {

    private static final String PHONE = "0123456789abcdef".repeat(2);

    private static int port;

    @Autowired
    private JdbcTemplate database;

    @Autowired
    private CaptureStore store;

    @DynamicPropertySource
    static void port(DynamicPropertyRegistry registry) throws Exception {
        try (ServerSocket free = new ServerSocket(0)) {
            port = free.getLocalPort();
        }
        registry.add("reqo.capture.port", () -> port);
    }

    @AfterEach
    void stop() throws Exception {
        turn(false, false);
        call(DELETE, "/api/capture/calls").andExpect(status().isNoContent());
        call(PUT, "/api/capture/rules", "{\"rules\":[]}").andExpect(status().isOk());
    }

    private void turn(boolean running, boolean wifi) throws Exception {
        call(PUT, "/api/capture", "{\"running\":%s,\"wifi\":%s}".formatted(running, wifi)).andExpect(status().isNoContent());
    }

    private String pairingCode() throws Exception {
        return JsonPath.read(call(GET, "/api/capture").andReturn().getResponse().getContentAsString(), "$.pairingCode");
    }

    private static String tokenOf(String pairingCode) {
        return pairingCode.split(":")[3];
    }

    private static String prove(String token, String text) {
        return new Pairing(token, null).prove(text);
    }

    /** Connects like the phone library, which has also checked the computer's proof by now. */
    private static WebSocket connect(String token) throws Exception {
        return connect(token, new java.util.concurrent.LinkedBlockingQueue<>());
    }

    /** @param received what the computer sends to the app */
    private static WebSocket connect(String token, java.util.concurrent.BlockingQueue<String> received) throws Exception {
        WebSocket.Listener listener = new WebSocket.Listener() {
            private final StringBuilder text = new StringBuilder();

            @Override
            public java.util.concurrent.CompletionStage<?> onText(WebSocket socket, CharSequence part, boolean last) {
                text.append(part);
                if (last) {
                    received.add(text.toString());
                    text.setLength(0);
                }
                socket.request(1);
                return null;
            }
        };
        SSLContext trusting = SSLContext.getInstance("TLS");
        TrustAnything trust = new TrustAnything();
        trusting.init(null, new TrustManager[] {trust}, new SecureRandom());
        WebSocket app = HttpClient.newBuilder().sslContext(trusting).build().newWebSocketBuilder()
                .header("X-Reqo-Nonce", PHONE)
                .buildAsync(URI.create("wss://127.0.0.1:" + port + "/"), listener)
                .join();
        String fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(trust.seen.getEncoded()));
        app.sendText(prove(token, "app:" + fingerprint) + "\n" + PHONE + "\nCaf\u00e9 \u00b7 Pixel", true).join();
        return app;
    }

    private void waitForPhones(int count) throws Exception {
        for (int i = 0; i < 100; i++) {
            List<?> phones = JsonPath.read(state(), "$.phones[?(@.connected)]");
            if (phones.size() == count) {
                return;
            }
            Thread.sleep(50);
        }
        throw new AssertionError("not " + count + " connected phones: " + state());
    }

    private String state() throws Exception {
        return call(GET, "/api/capture").andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private void waitForCalls(int count) throws Exception {
        for (int i = 0; i < 100 && store.after(0).calls().size() < count; i++) {
            Thread.sleep(50);
        }
        assertThat(store.after(0).calls()).hasSize(count);
    }

    @Test
    void isOffUntilTurnedOn() throws Exception {
        call(GET, "/api/capture")
                .andExpect(jsonPath("$.running").value(false))
                .andExpect(jsonPath("$.pairingCode").value(nullValue()))
                .andExpect(jsonPath("$.pairingLink").value(nullValue()))
                .andExpect(jsonPath("$.port").value(port));
        assertThatThrownBy(() -> new Socket(InetAddress.getLoopbackAddress(), port).close())
                .isInstanceOf(java.net.ConnectException.class);
    }

    @Test
    void receivesCallsFromAPairedApp() throws Exception {
        turn(true, false);
        WebSocket app = connect(tokenOf(pairingCode()));
        app.sendText("""
                {"method":"POST","url":"https://x.test/login","startedAt":1000,"durationMs":12,
                 "requestHeaders":[{"name":"Authorization","value":"Bearer abc"}],
                 "requestBody":{"contentType":"application/json","text":"{}","sizeBytes":2,"truncated":false},
                 "status":201,"reason":"Created","responseHeaders":[{"name":"X-A","value":"1"}],
                 "responseBody":{"contentType":"text/plain","text":"hi","sizeBytes":2,"truncated":false},
                 "error":null,"future":true}""", true).join();
        app.sendText("not json", true).join();
        app.sendText("{\"method\":\"GET\",\"url\":\"https://x.test/down\",\"error\":\"UnknownHostException\"}", true).join();
        waitForCalls(2);

        String state = call(GET, "/api/capture")
                .andExpect(jsonPath("$.phones[*].name", contains("Caf\u00e9 \u00b7 Pixel")))
                .andExpect(jsonPath("$.calls[0].status").value(201))
                .andExpect(jsonPath("$.calls[0].failed").value(false))
                .andExpect(jsonPath("$.calls[1].status").value(nullValue()))
                .andExpect(jsonPath("$.calls[1].failed").value(true))
                .andReturn().getResponse().getContentAsString();
        assertThat(state).doesNotContain("Bearer abc");
        int first = JsonPath.read(state, "$.calls[0].id");

        call(GET, "/api/capture?after=" + first).andExpect(jsonPath("$.calls", hasSize(1)));
        call(GET, "/api/capture/calls/" + first)
                .andExpect(jsonPath("$.requestHeaders[0].value").value("Bearer abc"))
                .andExpect(jsonPath("$.requestBody.text").value("{}"))
                .andExpect(jsonPath("$.response.body").value("hi"))
                .andExpect(jsonPath("$.response.headers[0].name").value("X-A"));
        call(GET, "/api/capture/calls?ids=" + (first + 1) + "," + first + ",999")
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].id").value(first))
                .andExpect(jsonPath("$[0].response.body").value("hi"))
                .andExpect(jsonPath("$[1].error").value("UnknownHostException"));

        call(DELETE, "/api/capture/calls").andExpect(status().isNoContent());
        call(GET, "/api/capture").andExpect(jsonPath("$.calls", empty())).andExpect(jsonPath("$.first").value(first + 2));
        call(GET, "/api/capture/calls/" + first).andExpect(status().isNotFound());
    }

    @Test
    void givesAppsTheRulesAndAsksThemToMakeCallsAgain() throws Exception {
        call(PUT, "/api/capture/rules", """
                {"rules":[
                  {"id":"r1","method":"post","urlContains":"/orders","outcome":"MOCK","status":503,
                   "contentType":"application/json","body":"{\\"down\\":true}","delayMs":1500},
                  {"id":"r2","urlContains":"/pay","outcome":"FAIL","failure":"OFFLINE"},
                  {"id":"r3","outcome":"PASS","bytesPerSecond":20000,"enabled":false}]}""")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rules[0].method").value("POST"))
                .andExpect(jsonPath("$.rules[1].delayMs").value(0))
                .andExpect(jsonPath("$.rules[2].enabled").value(false));
        call(GET, "/api/capture/rules").andExpect(jsonPath("$.rules", hasSize(3)));
        call(PUT, "/api/capture/rules", "{\"rules\":[{\"id\":\"a\",\"outcome\":\"MOCK\",\"status\":42,\"delayMs\":-1}]}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors['rules[0].status']").exists())
                .andExpect(jsonPath("$.errors['rules[0].delayMs']").exists());
        call(PUT, "/api/capture/rules", "{\"rules\":[{\"id\":\"a\",\"outcome\":\"PASS\"},{\"id\":\"a\",\"outcome\":\"PASS\"}]}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_RULES"));

        // An app gets the enabled rules once it is connected, and again whenever they change.
        turn(true, false);
        java.util.concurrent.BlockingQueue<String> received = new java.util.concurrent.LinkedBlockingQueue<>();
        WebSocket app = connect(tokenOf(pairingCode()), received);
        String rules = received.poll(10, java.util.concurrent.TimeUnit.SECONDS);
        assertThat(JsonPath.<String>read(rules, "$.type")).isEqualTo("rules");
        assertThat(JsonPath.<List<String>>read(rules, "$.rules[*].label")).containsExactly("Mocked 503 after 1.5 s", "Offline");
        assertThat(JsonPath.<String>read(rules, "$.rules[0].outcome")).isEqualTo("mock");
        assertThat(JsonPath.<String>read(rules, "$.rules[0].body")).isEqualTo("{\"down\":true}");
        assertThat(JsonPath.<String>read(rules, "$.rules[1].failure")).isEqualTo("offline");
        call(PUT, "/api/capture/rules", "{\"rules\":[{\"id\":\"r3\",\"outcome\":\"PASS\",\"delayMs\":2000}]}")
                .andExpect(status().isOk());
        rules = received.poll(10, java.util.concurrent.TimeUnit.SECONDS);
        assertThat(JsonPath.<List<String>>read(rules, "$.rules[*].label")).containsExactly("Delayed");

        app.sendText("""
                {"method":"POST","url":"https://x.test/orders","startedAt":1,"durationMs":1500,"status":503,
                 "responseBody":{"contentType":"application/json","text":"{}","sizeBytes":2,"truncated":false},
                 "error":null,"ref":"7","rule":"Mocked 503 after 1.5 s","replayed":true}""", true).join();
        app.sendText("{\"method\":\"GET\",\"url\":\"https://x.test/old\",\"status\":200}", true).join();
        waitForCalls(2);
        String state = state();
        assertThat(JsonPath.<String>read(state, "$.calls[0].rule")).isEqualTo("Mocked 503 after 1.5 s");
        assertThat(JsonPath.<Boolean>read(state, "$.calls[0].replayed")).isTrue();
        assertThat(JsonPath.<Boolean>read(state, "$.calls[1].replayed")).isFalse();
        int made = JsonPath.read(state, "$.calls[0].id");

        call(POST, "/api/capture/calls/" + made + "/replay").andExpect(status().isNoContent());
        String replay = received.poll(10, java.util.concurrent.TimeUnit.SECONDS);
        assertThat(replay).isEqualTo("{\"type\":\"replay\",\"ref\":\"7\"}");
        // Earlier libraries send no reference.
        call(POST, "/api/capture/calls/" + (made + 1) + "/replay")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CANNOT_REPLAY"));
        call(POST, "/api/capture/calls/999/replay").andExpect(status().isNotFound());

        app.sendClose(WebSocket.NORMAL_CLOSURE, "").join();
        waitForPhones(0);
        call(POST, "/api/capture/calls/" + made + "/replay")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("APP_GONE"));
    }

    @Test
    void keepsTheMessagesOfWebSocketsWithTheirCall() throws Exception {
        turn(true, false);
        WebSocket app = connect(tokenOf(pairingCode()));
        // A message sent before the socket opened comes first.
        app.sendText("{\"type\":\"frame\",\"socket\":\"3\",\"direction\":\"sent\",\"seq\":1,\"at\":5,\"text\":\"hi\",\"base64\":null,"
                + "\"sizeBytes\":2,\"truncated\":false}", true).join();
        app.sendText("{\"method\":\"GET\",\"url\":\"https://x.test/live\",\"status\":101,\"socket\":\"3\"}", true).join();
        app.sendText("{\"type\":\"frame\",\"socket\":\"3\",\"direction\":\"closed\",\"seq\":3,\"at\":7,\"text\":\"1000 done\"}", true).join();
        app.sendText("{\"type\":\"frame\",\"socket\":\"3\",\"direction\":\"received\",\"seq\":2,\"at\":6,\"text\":null,\"base64\":\"AQI=\","
                + "\"sizeBytes\":2,\"truncated\":false}", true).join();
        app.sendText("{\"type\":\"frame\",\"socket\":\"3\",\"direction\":\"sideways\",\"text\":\"no\"}", true).join();
        app.sendText("{\"method\":\"GET\",\"url\":\"https://x.test/plain\",\"status\":200}", true).join();
        waitForCalls(2);
        String state = state();
        assertThat(JsonPath.<Boolean>read(state, "$.calls[0].socket")).isTrue();
        assertThat(JsonPath.<Boolean>read(state, "$.calls[1].socket")).isFalse();
        int live = JsonPath.read(state, "$.calls[0].id");
        for (int i = 0; i < 100 && store.frames(live).orElseThrow().size() < 3; i++) {
            Thread.sleep(50);
        }
        call(GET, "/api/capture/calls/" + live + "/frames")
                .andExpect(jsonPath("$[*].direction", contains("sent", "received", "closed")))
                .andExpect(jsonPath("$[0].text").value("hi"))
                .andExpect(jsonPath("$[1].base64").value("AQI="))
                .andExpect(jsonPath("$[2].text").value("1000 done"));
        call(GET, "/api/capture/calls/" + (live + 1) + "/frames").andExpect(jsonPath("$", empty()));
        call(GET, "/api/capture/calls/999/frames").andExpect(status().isNotFound());
        call(DELETE, "/api/capture/calls").andExpect(status().isNoContent());
        call(GET, "/api/capture/calls/" + live + "/frames").andExpect(status().isNotFound());
    }

    @Test
    void keepsADisconnectedAppAwayUntilItIsAskedAgain() throws Exception {
        turn(true, true);
        String token = tokenOf(pairingCode());
        connect(token);
        waitForPhones(1);

        call(DELETE, "/api/capture/phones/" + PHONE).andExpect(status().isNoContent());
        waitForPhones(0);
        // A paired app connects again by itself, which Reqo turns down now.
        connect(token);
        Thread.sleep(500);
        waitForPhones(0);

        call(POST, "/api/capture/phones", "{\"address\":\"127.0.0.1\"}").andExpect(status().isNoContent());
        connect(token);
        waitForPhones(1);
    }

    @Test
    void refusesAnAppWithoutTheCode() throws Exception {
        turn(true, false);
        WebSocket stranger = connect("0".repeat(32));
        for (int i = 0; i < 100 && !stranger.isInputClosed(); i++) {
            Thread.sleep(50);
        }
        assertThat(stranger.isInputClosed()).isTrue();
        call(GET, "/api/capture").andExpect(jsonPath("$.phones", empty())).andExpect(jsonPath("$.calls", empty()));

        // A web page cannot even open the connection.
        assertThatThrownBy(() -> {
            SSLContext trusting = SSLContext.getInstance("TLS");
            trusting.init(null, new TrustManager[] {new TrustAnything()}, new SecureRandom());
            HttpClient.newBuilder().sslContext(trusting).build().newWebSocketBuilder()
                    .buildAsync(URI.create("wss://127.0.0.1:" + port + "/"), new WebSocket.Listener() {}).join();
        }).isInstanceOf(CompletionException.class);
    }

    @Test
    void takesOverTheCodeOfAnotherComputer() throws Exception {
        turn(true, false);
        String code = "reqo:1:" + port + ":" + "ab".repeat(16);
        call(PUT, "/api/capture/pairing", "{\"code\":\".addInterceptor(Reqo.interceptor('A', '%s'))\"}".formatted(code))
                .andExpect(status().isNoContent());
        assertThat(pairingCode()).isEqualTo(code);
        connect(tokenOf(code));
        waitForPhones(1);

        for (String wrong : List.of("", "hello", "reqo:1:" + port + ":abc", "reqo:1:1:" + "ab".repeat(16))) {
            call(PUT, "/api/capture/pairing", "{\"code\":\"%s\"}".formatted(wrong))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_CODE"));
        }
        assertThat(pairingCode()).isEqualTo(code);
    }

    @Test
    void findsPhonesAndAsksOnlyTheChosenOnes() throws Exception {
        call(POST, "/api/capture/phones", "{\"address\":\"127.0.0.1\"}").andExpect(status().isConflict());
        turn(true, true);
        String id = prove(tokenOf(pairingCode()), "find");
        try (DatagramSocket phone = new DatagramSocket(port + 2)) {
            phone.setSoTimeout(1000);
            announce(phone, "0".repeat(64), "Stranger");
            announce(phone, id, "Shop \u00b7 Pixel");
            for (int i = 0; i < 100 && state().contains("\"phones\":[]"); i++) {
                Thread.sleep(20);
            }
            call(GET, "/api/capture")
                    .andExpect(jsonPath("$.phones", hasSize(1)))
                    .andExpect(jsonPath("$.phones[0].name").value("Shop \u00b7 Pixel"))
                    .andExpect(jsonPath("$.phones[0].address").value("127.0.0.1"))
                    .andExpect(jsonPath("$.phones[0].connected").value(false));
            assertThat(invitation(phone)).isNull();

            call(PUT, "/api/capture/phones/" + PHONE).andExpect(status().isNoContent());
            assertThat(invitation(phone)).isEqualTo("REQO+ " + id + " now");
            announce(phone, id, "Shop \u00b7 Pixel");
            assertThat(invitation(phone)).isEqualTo("REQO+ " + id + " auto");

            call(DELETE, "/api/capture/phones/" + PHONE).andExpect(status().isNoContent());
            announce(phone, id, "Shop \u00b7 Pixel");
            assertThat(invitation(phone)).isNull();
            call(PUT, "/api/capture/phones/" + "f".repeat(32)).andExpect(status().isNotFound());

            // The app restarts: it is listed once, under its new id.
            byte[] restarted = ("REQO! " + id + " " + "e".repeat(32) + " Shop \u00b7 Pixel").getBytes(StandardCharsets.UTF_8);
            phone.send(new DatagramPacket(restarted, restarted.length, InetAddress.getLoopbackAddress(), port));
            for (int i = 0; i < 100 && state().contains(PHONE); i++) {
                Thread.sleep(20);
            }
            call(GET, "/api/capture").andExpect(jsonPath("$.phones[*].id", contains("e".repeat(32))));

            // By its address, and again later by itself, because the app may have been closed.
            call(POST, "/api/capture/phones", "{\"address\":\" 127.0.0.1 \"}").andExpect(status().isNoContent());
            assertThat(invitation(phone)).isEqualTo("REQO+ " + id + " now");
            phone.setSoTimeout(5000);
            assertThat(invitation(phone)).isEqualTo("REQO+ " + id + " auto");
            call(DELETE, "/api/capture/phones/" + "e".repeat(32)).andExpect(status().isNoContent());
            assertThat(invitation(phone)).isNull();
        }
        for (String wrong : List.of("", "example.com", "1.2.3", "1.2.3.4.5", "1.2.3.256", "1.2.3.4.")) {
            call(POST, "/api/capture/phones", "{\"address\":\"%s\"}".formatted(wrong)).andExpect(status().isBadRequest());
        }
    }

    private static void announce(DatagramSocket phone, String id, String name) throws Exception {
        byte[] text = ("REQO! " + id + " " + PHONE + " " + name).getBytes(StandardCharsets.UTF_8);
        phone.send(new DatagramPacket(text, text.length, InetAddress.getLoopbackAddress(), port));
    }

    private static String invitation(DatagramSocket phone) throws Exception {
        DatagramPacket packet = new DatagramPacket(new byte[256], 256);
        try {
            phone.receive(packet);
        } catch (SocketTimeoutException e) {
            return null;
        }
        return new String(packet.getData(), 0, packet.getLength(), StandardCharsets.US_ASCII);
    }

    @Test
    void keepsThePairingEncryptedUntilItIsReset() throws Exception {
        turn(true, false);
        String code = pairingCode();
        assertThat(code).matches("reqo:1:" + port + ":[0-9a-f]{32}");
        turn(false, false);
        turn(true, false);
        assertThat(pairingCode()).isEqualTo(code);
        assertThat(database.queryForList("SELECT token || keystore FROM capture_pairing", String.class))
                .singleElement().asString().startsWith("v1:").doesNotContain(tokenOf(code));

        call(POST, "/api/capture/pairing").andExpect(status().isNoContent());
        assertThat(pairingCode()).isNotEqualTo(code);
        connect(tokenOf(code));
        connect(tokenOf(pairingCode()));
        waitForPhones(1);
    }

    @Test
    void opensToTheNetworkOnlyWhenAskedTo() throws Exception {
        turn(true, false);
        for (String address : addresses()) {
            assertThatThrownBy(() -> {
                try (Socket socket = new Socket()) {
                    socket.connect(new java.net.InetSocketAddress(address, port), 500);
                }
            }).isInstanceOf(java.io.IOException.class);
        }
        String code = pairingCode();
        assertThat(pairingLink()).startsWith("reqo://pair?c=" + code.replace(":", "%3A") + "&n=");

        turn(true, true);
        assertThat(pairingCode()).isEqualTo(code); // the same everywhere
        for (String address : addresses()) {
            new Socket(address, port).close();
        }
        // Phones scanning the QR code learn where to find this computer.
        String withAddresses = java.net.URLDecoder.decode(pairingLink().split("[?&]")[1].substring(2), StandardCharsets.UTF_8);
        assertThat(withAddresses).startsWith(code);
        if (!withAddresses.equals(code)) {
            assertThat(addresses()).containsAll(List.of(withAddresses.substring(code.length() + 1).split(",")));
        }
    }

    @Test
    void namesTheComputerInTheLink() {
        assertThat(CaptureService.link("reqo:1:1:ab", List.of("10.0.0.2", "192.168.1.3")))
                .startsWith("reqo://pair?c=reqo%3A1%3A1%3Aab%3A10.0.0.2%2C192.168.1.3&n=")
                .doesNotContain("+");
    }

    private String pairingLink() throws Exception {
        return JsonPath.read(state(), "$.pairingLink");
    }

    /** This computer's addresses in its networks. */
    private static List<String> addresses() throws Exception {
        return NetworkInterface.networkInterfaces()
                .flatMap(NetworkInterface::inetAddresses)
                .filter(address -> address instanceof Inet4Address && address.isSiteLocalAddress())
                .map(InetAddress::getHostAddress)
                .toList();
    }

    @Test
    void saysWhenThePortIsTaken() throws Exception {
        try (ServerSocket other = new ServerSocket(port, 1, InetAddress.getByName("127.0.0.1"))) {
            call(PUT, "/api/capture", "{\"running\":true,\"wifi\":false}")
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PORT_IN_USE"));
        }
        call(GET, "/api/capture").andExpect(jsonPath("$.running").value(false));
    }

    @Test
    void keepsWholeImagesToShowAndNothingElse() {
        java.util.function.BiFunction<String, CapturedCall.Body, String> image = (type, body) ->
                new CapturedCall.Message("GET", "https://x.test/a.png", 0, 0, null, null, 200, null, null, body, null)
                        .toCall(1, "App", null).responseImage();
        assertThat(image.apply("png", new CapturedCall.Body("image/png", null, 7, false, "iVBORwABAg=="))).isEqualTo("iVBORwABAg==");
        assertThat(image.apply("jpeg", new CapturedCall.Body("IMAGE/JPEG; q=1", null, 7, false, "iVBORwABAg=="))).isEqualTo("iVBORwABAg==");
        assertThat(image.apply("cut", new CapturedCall.Body("image/png", null, 9, true, "iVBORwABAg=="))).isNull();
        assertThat(image.apply("html", new CapturedCall.Body("text/html", null, 7, false, "iVBORwABAg=="))).isNull();
        assertThat(image.apply("svg", new CapturedCall.Body("image/svg+xml", null, 7, false, "iVBORwABAg=="))).isNull();
        assertThat(image.apply("odd", new CapturedCall.Body("image/png", null, 7, false, "\"><script>"))).isNull();
        assertThat(image.apply("old", new CapturedCall.Body("image/png", null, 7, false))).isNull();
        CapturedCall withRequestImage = new CapturedCall.Message("POST", "https://x.test", 0, 0, null,
                new CapturedCall.Body("image/png", null, 7, false, "iVBORwABAg=="), null, null, null, null, "offline")
                .toCall(2, "App", null);
        assertThat(withRequestImage.requestBody().base64()).isNull();
        assertThat(withRequestImage.responseImage()).isNull();
    }

    @Test
    void forgetsTheOldestCallsFirst() {
        CaptureStore full = new CaptureStore();
        String body = "x".repeat(CaptureStore.MAX_SIZE / 10);
        for (int i = 0; i < 20; i++) {
            full.add("App", new CapturedCall.Message("GET", "https://x.test", 0, 0, null, null, 200, null, null,
                    new CapturedCall.Body(null, body, body.length(), false), null));
        }
        assertThat(full.after(0).calls()).hasSizeBetween(8, 10);
        assertThat(full.after(0).latest()).isEqualTo(20);
        assertThat(full.get(1)).isEmpty();

        CaptureStore many = new CaptureStore();
        for (int i = 0; i < CaptureStore.MAX_CALLS + 5; i++) {
            many.add("App", new CapturedCall.Message(null, null, 0, 0, null, null, null, null, null, null, null));
        }
        assertThat(many.after(0).first()).isEqualTo(6);
    }

    /** Any certificate and host name will do, as in the phone library. */
    private static final class TrustAnything extends X509ExtendedTrustManager {
        private X509Certificate seen;

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String type) {}

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String type) {}

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String type, Socket socket) {}

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String type, Socket socket) {}

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String type, javax.net.ssl.SSLEngine engine) {}

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String type, javax.net.ssl.SSLEngine engine) {
            seen = chain[0];
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }
}
