package com.reqo.capture;

import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.TreeSet;
import org.springframework.stereotype.Component;

/** The latest calls, in memory only, because they can contain passwords and personal data. */
@Component
class CaptureStore {

    static final int MAX_CALLS = 1000;
    static final int MAX_SIZE = 40_000_000;
    /** The latest messages of each WebSocket. */
    static final int MAX_FRAMES = 1000;
    /** Messages that came before their socket's call, as messages sent before it opened do. */
    private static final int MAX_WAITING = 100;

    private final TreeMap<Long, CapturedCall> calls = new TreeMap<>();
    private long latest;
    private long size;
    private final java.util.Map<Long, java.util.ArrayDeque<Frame>> frames = new java.util.HashMap<>();
    private final java.util.Map<String, Long> sockets = new java.util.HashMap<>();
    private final java.util.LinkedHashMap<String, List<Frame>> waiting = new java.util.LinkedHashMap<>();

    synchronized void add(String app, CapturedCall.Message message) {
        add(app, null, message);
    }

    /** @param phone the connection it came over */
    synchronized void add(String app, String phone, CapturedCall.Message message) {
        latest++;
        CapturedCall call = message.toCall(latest, app, phone);
        calls.put(latest, call);
        size += call.size();
        if (call.socket() != null) {
            String key = phone + "/" + call.socket();
            sockets.put(key, latest);
            List<Frame> early = waiting.remove(key);
            if (early != null) {
                early.forEach(frame -> keep(latest, frame));
            }
        }
        trim();
    }

    /** Adds a message of a WebSocket to the call that opened it. */
    synchronized void addFrame(String phone, Frame frame) {
        String key = phone + "/" + frame.socket();
        Long id = sockets.get(key);
        if (id != null && calls.containsKey(id)) {
            keep(id, frame);
            trim();
            return;
        }
        List<Frame> early = waiting.computeIfAbsent(key, ignored -> new java.util.ArrayList<>());
        if (early.size() < MAX_WAITING) {
            early.add(frame);
        }
        while (waiting.size() > MAX_WAITING) {
            waiting.remove(waiting.keySet().iterator().next());
        }
    }

    private void keep(long id, Frame frame) {
        java.util.ArrayDeque<Frame> kept = frames.computeIfAbsent(id, ignored -> new java.util.ArrayDeque<>());
        kept.add(frame);
        size += frame.size();
        if (kept.size() > MAX_FRAMES) {
            size -= kept.removeFirst().size();
        }
    }

    private void trim() {
        while (calls.size() > MAX_CALLS || (size > MAX_SIZE && calls.size() > 1)) {
            CapturedCall gone = calls.pollFirstEntry().getValue();
            size -= gone.size();
            java.util.ArrayDeque<Frame> itsFrames = frames.remove(gone.id());
            if (itsFrames != null) {
                size -= itsFrames.stream().mapToInt(Frame::size).sum();
            }
        }
    }

    /** The messages kept of the WebSocket that a call opened, oldest first; empty for other calls. */
    synchronized Optional<List<Frame>> frames(long id) {
        if (!calls.containsKey(id)) {
            return Optional.empty();
        }
        return Optional.of(frames.getOrDefault(id, new java.util.ArrayDeque<>()).stream()
                .sorted(java.util.Comparator.comparing(Frame::seq)) // stable, so frames without a number stay as they came
                .toList());
    }

    synchronized Optional<CapturedCall> get(long id) {
        return Optional.ofNullable(calls.get(id));
    }

    /** The ones of these that are kept, oldest first. */
    synchronized List<CapturedCall> all(Collection<Long> ids) {
        return new TreeSet<>(ids).stream().map(calls::get).filter(Objects::nonNull).toList();
    }

    synchronized void clear() {
        calls.clear();
        frames.clear();
        sockets.clear();
        waiting.clear();
        size = 0;
    }

    /** @param first the oldest call still kept. Anything before it is gone. */
    record Page(long first, long latest, List<CapturedCall.Summary> calls) {}

    /** Gives what came after a call, so that a list can follow along cheaply. */
    synchronized Page after(long id) {
        return new Page(calls.isEmpty() ? latest + 1 : calls.firstKey(), latest,
                calls.tailMap(id, false).values().stream().map(CapturedCall::summary).toList());
    }
}
