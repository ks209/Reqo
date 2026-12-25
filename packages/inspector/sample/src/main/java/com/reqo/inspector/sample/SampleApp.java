package com.reqo.inspector.sample;

import com.reqo.inspector.Reqo;
import java.io.IOException;
import java.util.logging.Level;
import java.util.logging.Logger;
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
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;

/**
 * Stands in for an Android app, to try the inspector without a phone. It makes HTTPS calls with a pinned certificate to a
 * small server of its own, so nothing leaves this computer. Takes the pairing code as its argument.
 */
public final class SampleApp {

    private static final MediaType JSON = MediaType.parse("application/json");

    public static void main(String[] args) throws Exception {
        Logger.getLogger(MockWebServer.class.getName()).setLevel(Level.OFF);
        HeldCertificate certificate = new HeldCertificate.Builder().addSubjectAlternativeName("localhost").build();
        MockWebServer server = startServer(certificate);
        OkHttpClient client = client(certificate, args.length > 0 ? args[0] : "");
        String base = "https://localhost:" + server.getPort();
        // Live prices over a WebSocket, which Reqo shows message by message.
        WebSocket live = Reqo.newWebSocket(client, new Request.Builder().url(base + "/v1/live").build(),
                new WebSocketListener() {
                    @Override
                    public void onMessage(WebSocket socket, String text) {
                        System.out.println("live " + text);
                    }
                });

        for (int i = 1; ; i++) {
            call(client, new Request.Builder().url(base + "/v1/login")
                    .post(RequestBody.create("{\"user\":\"demo\",\"password\":\"not-a-real-one\"}", JSON)));
            call(client, new Request.Builder().url(base + "/v1/orders?page=" + i).header("Authorization", "Bearer sample-token"));
            call(client, new Request.Builder().url(base + "/v1/missing/" + i).delete());
            call(client, new Request.Builder().url(base + "/v1/avatar.png"));
            live.send("{\"subscribe\":\"prices\",\"round\":" + i + "}");
            Thread.sleep(2000);
        }
    }

    /** A picture of one pixel, for the inspector to show. */
    private static final byte[] AVATAR = java.util.Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

    private static OkHttpClient client(HeldCertificate certificate, String pairingCode) {
        HandshakeCertificates trusted =
                new HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate()).build();
        return new OkHttpClient.Builder()
                .sslSocketFactory(trusted.sslSocketFactory(), trusted.trustManager())
                .certificatePinner(new CertificatePinner.Builder()
                        .add("localhost", CertificatePinner.pin(certificate.certificate())).build())
                .addInterceptor(Reqo.interceptor("Sample shop", pairingCode, true))
                .build();
    }

    private static void call(OkHttpClient client, Request.Builder request) {
        try (Response response = client.newCall(request.build()).execute()) {
            boolean image = "image/png".equals(response.header("Content-Type"));
            System.out.println(response.code() + " " + (image ? response.body().bytes().length + " bytes" : response.body().string()));
        } catch (IOException e) {
            System.out.println("failed " + e);
        }
    }

    private static MockWebServer startServer(HeldCertificate certificate) throws IOException {
        MockWebServer server = new MockWebServer();
        server.useHttps(new HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory(), false);
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest request) {
                MockResponse response = new MockResponse().setHeader("Content-Type", "application/json");
                if (request.getPath().startsWith("/v1/login")) {
                    return response.setHeader("Set-Cookie", "session=sample").setBody("{\"token\":\"sample-token\"}");
                }
                if (request.getPath().startsWith("/v1/live")) {
                    return new MockResponse().withWebSocketUpgrade(new WebSocketListener() {
                        @Override
                        public void onMessage(WebSocket socket, String text) {
                            socket.send("{\"tea\":4.5,\"cake\":3}");
                        }
                    });
                }
                if (request.getPath().startsWith("/v1/avatar.png")) {
                    return new MockResponse().setHeader("Content-Type", "image/png").setBody(new okio.Buffer().write(AVATAR));
                }
                if (request.getPath().startsWith("/v1/orders")) {
                    return response.setBody("{\"orders\":[{\"id\":1,\"item\":\"tea\"},{\"id\":2,\"item\":\"cake\"}]}");
                }
                return response.setResponseCode(404).setBody("{\"error\":\"Not found\"}");
            }
        });
        server.start();
        return server;
    }
}
