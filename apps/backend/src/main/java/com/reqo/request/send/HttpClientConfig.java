package com.reqo.request.send;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class HttpClientConfig {

    static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(10);

    /**
     * The client never follows redirects by itself. {@link HttpSender} does when a request asks for it, leaving out
     * credentials on the way to another host. {@code shutdownNow} keeps a slow call from delaying exit.
     */
    @Bean(destroyMethod = "shutdownNow")
    HttpClient httpClient() {
        return HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(CONNECT_TIMEOUT)
                .build();
    }
}
