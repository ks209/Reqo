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

    private final TreeMap<Long, CapturedCall> calls = new TreeMap<>();
    private long latest;
    private long size;

    synchronized void add(String app, CapturedCall.Message message) {
        add(app, null, message);
    }

    /** @param phone the connection it came over */
    synchronized void add(String app, String phone, CapturedCall.Message message) {
        latest++;
        CapturedCall call = message.toCall(latest, app, phone);
        calls.put(latest, call);
        size += call.size();
        while (calls.size() > MAX_CALLS || (size > MAX_SIZE && calls.size() > 1)) {
            size -= calls.pollFirstEntry().getValue().size();
        }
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
