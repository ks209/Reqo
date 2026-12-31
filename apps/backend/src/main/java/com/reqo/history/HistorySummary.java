package com.reqo.history;

import java.time.Instant;

/**
 * A request in the history list, without its body.
 *
 * @param url    the address as sent, with variables replaced and secrets left out, or as typed when it could not be built
 * @param status the response's status, or null when sending failed
 */
public record HistorySummary(String id, String projectId, String requestId, String name, String method, String url,
        Integer status, String errorCode, String errorMessage, Long durationMs, Long sizeBytes, Instant sentAt) {}
