package com.reqo.inspector;

import java.io.IOException;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.Response;
import okio.Okio;

/** The latest calls, to make again when the computer asks: through the app's own client, as the app made them. */
final class Replays {

    static final int KEPT = 100;

    private final Map<String, Call> calls = new LinkedHashMap<String, Call>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Call> eldest) {
            return size() > KEPT;
        }
    };
    private final Set<Call> replays = Collections.newSetFromMap(new WeakHashMap<>());
    private long next;

    /** Keeps a call, and gives the reference that the computer names it by. */
    synchronized String remember(Call call) {
        String ref = Long.toString(++next);
        calls.put(ref, call);
        return ref;
    }

    /** Whether this call is one that the computer asked for, which happens once. */
    synchronized boolean isReplay(Call call) {
        return replays.remove(call);
    }

    /** Makes a kept call again, and reads its response, so that it is captured like the first. */
    void replay(String ref) {
        Call copy;
        synchronized (this) {
            Call original = calls.get(ref);
            if (original == null) {
                return; // Too old, or made before the app restarted.
            }
            copy = original.clone();
            replays.add(copy);
        }
        copy.enqueue(new Callback() {
            @Override
            public void onResponse(Call call, Response response) throws IOException {
                try (Response read = response) {
                    read.body().source().readAll(Okio.blackhole());
                }
            }

            @Override
            public void onFailure(Call call, IOException e) {
                // Captured as it failed.
            }
        });
    }
}
