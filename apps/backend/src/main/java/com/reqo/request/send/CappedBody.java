package com.reqo.request.send;

import java.io.ByteArrayOutputStream;
import java.net.http.HttpResponse.BodySubscriber;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;

/**
 * A response body that stops downloading at a limit, so a huge or endless response cannot exhaust memory.
 *
 * @param truncated whether the body was cut off at the limit, or stopped early, so it may end inside a character
 * @param stopped   whether it was stopped before its end, by a cancel or the time limit, as with an event stream
 */
record CappedBody(byte[] bytes, boolean truncated, boolean stopped) {

    static Subscriber subscriber(int limit) {
        return new Subscriber(limit);
    }

    /** Also gives what has arrived so far, and can end the body early with that. */
    static final class Subscriber implements BodySubscriber<CappedBody> {

        private final int limit;
        private final ByteArrayOutputStream received = new ByteArrayOutputStream();
        private final CompletableFuture<CappedBody> result = new CompletableFuture<>();
        private Flow.Subscription subscription;

        Subscriber(int limit) {
            this.limit = limit;
        }

        @Override
        public CompletionStage<CappedBody> getBody() {
            return result;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            synchronized (this) {
                this.subscription = subscription;
            }
            subscription.request(Long.MAX_VALUE);
        }

        @Override
        public void onNext(List<ByteBuffer> buffers) {
            synchronized (this) {
                if (result.isDone()) {
                    return;
                }
                for (ByteBuffer buffer : buffers) {
                    byte[] chunk = new byte[Math.min(buffer.remaining(), limit - received.size())];
                    buffer.get(chunk);
                    received.writeBytes(chunk);
                    if (buffer.hasRemaining()) {
                        subscription.cancel();
                        result.complete(new CappedBody(received.toByteArray(), true, false));
                        return;
                    }
                }
            }
        }

        @Override
        public void onError(Throwable error) {
            result.completeExceptionally(error);
        }

        @Override
        public synchronized void onComplete() {
            result.complete(new CappedBody(received.toByteArray(), false, false));
        }

        /** What has arrived so far. */
        synchronized byte[] snapshot() {
            return received.toByteArray();
        }

        /** Ends the body with what has arrived. Returns false when it had ended already. */
        synchronized boolean finishEarly() {
            if (result.isDone()) {
                return false;
            }
            // Completed first: cancelling can report an error, which must not win.
            boolean finished = result.complete(new CappedBody(received.toByteArray(), true, true));
            if (subscription != null) {
                subscription.cancel();
            }
            return finished;
        }
    }
}
