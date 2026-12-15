package tracker.application.ports;

import java.util.concurrent.atomic.LongAdder;

/** One sync's Jira attempts, shared by all its fetches and sampled after the workers stop. */
public final class JiraRequestStats {
    public record Snapshot(long requests, long retries, long rateLimited, long serverErrors, long timeouts) {
    }

    private final LongAdder requests = new LongAdder();
    private final LongAdder retries = new LongAdder();
    private final LongAdder rateLimited = new LongAdder();
    private final LongAdder serverErrors = new LongAdder();
    private final LongAdder timeouts = new LongAdder();

    public void request(boolean retry) {
        requests.increment();
        if (retry) {
            retries.increment();
        }
    }

    public void rateLimited() {
        rateLimited.increment();
    }

    public void serverError() {
        serverErrors.increment();
    }

    public void timeout() {
        timeouts.increment();
    }

    public Snapshot snapshot() {
        return new Snapshot(requests.sum(), retries.sum(), rateLimited.sum(), serverErrors.sum(), timeouts.sum());
    }
}
