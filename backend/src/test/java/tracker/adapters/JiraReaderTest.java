package tracker.adapters;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import tracker.adapters.jira.HttpTransport;
import tracker.adapters.jira.JiraCloudReader;
import tracker.adapters.jira.JiraConfig;
import tracker.application.dto.EpicSnapshot;
import tracker.application.dto.IssueSnapshot;
import tracker.application.dto.JiraField;
import tracker.application.ports.JiraAuthError;
import tracker.application.ports.JiraError;
import tracker.application.ports.JiraRequestStats;

/** The Jira Cloud reader against recorded REST v3 responses. */
class JiraReaderTest {
    static final String SITE = "https://acme-pay.atlassian.net";
    static final JiraConfig CFG = new JiraConfig(SITE, "bot@acme.vn", "token",
            List.of("customfield_10020", "customfield_10016", "timeoriginalestimate"));
    static final ObjectMapper JSON = new ObjectMapper();

    static String fx(String name) {
        try (var in = JiraReaderTest.class.getResourceAsStream("/jira/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    record Call(String method, URI uri, Map<String, String> headers, String body) {
    }

    /** Routes requests by "METHOD path" to responses; records every call. */
    static final class FakeSite implements HttpTransport {
        final Map<String, Function<Call, Response>> routes = new LinkedHashMap<>();
        final List<Call> calls = Collections.synchronizedList(new ArrayList<>());

        FakeSite on(String method, String path, Function<Call, Response> r) {
            routes.put(method + " " + path, r);
            return this;
        }

        @Override
        public Response send(String method, URI uri, Map<String, String> headers, String body) {
            Call c = new Call(method, uri, headers, body);
            calls.add(c);
            Function<Call, Response> r = routes.get(method + " " + uri.getPath());
            return r != null ? r.apply(c) : new Response(404, Map.of(), "");
        }
    }

    static HttpTransport.Response ok(String body) {
        return new HttpTransport.Response(200, Map.of(), body);
    }

    static HttpTransport.Response status(int code) {
        return new HttpTransport.Response(code, Map.of(), "");
    }

    static JiraCloudReader reader(FakeSite site, List<Double> sleeps) {
        return new JiraCloudReader(() -> CFG, sleeps::add, site);
    }

    static FakeSite searchSite(boolean incremental) {
        return new FakeSite().on("POST", "/rest/api/3/search/jql", c -> {
            try {
                JsonNode body = JSON.readTree(c.body());
                String jql = body.get("jql").asText();
                if (incremental && jql.startsWith("parent in (\"PAY-1100\")")) {
                    assertThat(body.has("expand")).isFalse();
                    return ok(fx("search_parents.json"));
                }
                assertThat(body.get("expand").asText()).isEqualTo("changelog");
                assertThat(body.get("fields").toString()).contains("customfield_10020", "worklog");
                if (jql.startsWith("parent in (\"PAY-1100\")")) {
                    return ok(fx("search_parents.json"));
                }
                assertThat(jql).startsWith("parent in (\"PAY-1102\")");
                if (incremental) {
                    assertThat(jql).contains("updated >= \"-");
                }
                boolean page2 = body.has("nextPageToken") && body.get("nextPageToken").asText().equals("page-2");
                return ok(fx(page2 ? "search_subtasks_page2.json" : "search_subtasks_page1.json"));
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        });
    }

    @Test
    void searchWalksEpicParentsThenSubtasksAcrossPages() {
        FakeSite site = searchSite(false)
                .on("GET", "/rest/api/3/issue/PAY-1213/worklog", c -> ok(fx("worklog_PAY-1213.json")))
                .on("GET", "/rest/api/3/issue/PAY-1213/changelog", c -> ok(fx("changelog_PAY-1213.json")));
        Map<String, IssueSnapshot> snaps = new LinkedHashMap<>();
        reader(site, new ArrayList<>()).search(List.of("PAY-1100"), null).forEach(s -> snaps.put(s.key(), s));
        assertThat(snaps.keySet()).containsExactly("PAY-1102", "PAY-1201", "PAY-1213");
        IssueSnapshot p = snaps.get("PAY-1102"), c = snaps.get("PAY-1201"), f = snaps.get("PAY-1213");
        assertThat(List.of(p.parentKey(), p.project(), p.created(), p.assignee().displayName()))
                .containsExactly("PAY-1100", "PAY", "2026-09-10", "Hoàng Minh");
        assertThat(List.of(c.statusName(), c.statusCategory(), c.fields().get("customfield_10016"))).containsExactly("Done", "done", "2026-09-15");
        assertThat(((Number) c.fields().get("timeoriginalestimate")).intValue()).isEqualTo(36000);
        // the second log was entered the day after the work
        assertThat(c.worklogs()).extracting(w -> w.date() + "/" + w.hours() + "/" + w.comment() + "/" + w.entered())
                .containsExactly("2026-09-15/5.0/Write spec/2026-09-15", "2026-09-14/5.0//2026-09-15");
        assertThat(c.changes()).extracting(x -> x.at() + "/" + x.field() + "/" + x.fromValue() + "/" + x.toValue())
                .containsExactly("2026-09-16/status/In Progress/Done");
        // truncated worklogs and changelog were fetched in full
        assertThat(f.worklogs()).extracting(w -> w.hours()).containsExactly(3.0, 2.5, 2.0);
        assertThat(f.worklogs().get(0).comment()).isEqualTo("plain text comment");
        assertThat(f.changes()).extracting(x -> x.at() + "/" + x.fromValue() + "/" + x.toValue() + "/" + x.toUser().displayName())
                .containsExactly("2026-09-30/5b10ac8d82e05b22cc7d4ef5/557058:binh/Trần Văn Bình",
                        "2026-10-05/557058:binh/5b10ac8d82e05b22cc7d4ef5/Hoàng Minh");
    }

    @Test
    void theChangelogIsReadOldestFirstWhateverOrderJiraSendsItIn() {
        // Jira Cloud embeds the changelog newest first; two changes on 10/19 must keep their order by time
        String issue = """
                {"key": "PAY-1213", "fields": {"summary": "x", "project": {"key": "PAY"},
                  "status": {"name": "Done", "statusCategory": {"key": "done"}}},
                 "changelog": {"startAt": 0, "maxResults": 3, "total": 3, "histories": [
                  {"created": "2026-10-20T09:00:00.000+0700", "items": [
                    {"field": "timeoriginalestimate", "fieldId": "timeoriginalestimate", "from": "21600", "to": "0"}]},
                  {"created": "2026-10-19T17:00:00.000+0700", "items": [
                    {"field": "timeoriginalestimate", "fieldId": "timeoriginalestimate", "from": "21600", "to": "21600"},
                    {"field": "status", "fromString": "In Progress", "toString": "Done"}]},
                  {"created": "2026-10-19T09:00:00.000+0700", "items": [
                    {"field": "timeoriginalestimate", "fieldId": "timeoriginalestimate", "from": "28800", "to": "21600"}]}]}}
                """;
        FakeSite site = new FakeSite().on("GET", "/rest/api/3/issue/PAY-1213", c -> ok(issue));
        IssueSnapshot s = reader(site, new ArrayList<>()).findIssue("PAY-1213").orElseThrow();
        assertThat(s.changes()).extracting(x -> x.at() + "/" + x.field() + "/" + x.fromValue() + "/" + x.toValue()).containsExactly(
                "2026-10-19/field:timeoriginalestimate/28800/21600", "2026-10-19/field:timeoriginalestimate/21600/21600",
                "2026-10-19/status/In Progress/Done", "2026-10-20/field:timeoriginalestimate/21600/0");
    }

    @Test
    void incrementalDiscoveryIsLightAndKeepsUnchangedParents() throws IOException {
        FakeSite site = new FakeSite().on("POST", "/rest/api/3/search/jql", c -> c.body().contains("PAY-1100")
                ? ok("""
                    {"issues":[{"key":"PAY-1102","fields":{"updated":"2026-10-01T00:00:00Z"}}]}
                    """)
                : ok("""
                    {"issues":[{"key":"PAY-1201","fields":{"parent":{"key":"PAY-1102"},"updated":"2026-10-03T00:00:00Z"}}]}
                    """));
        List<IssueSnapshot> issues = reader(site, new ArrayList<>()).search(List.of("PAY-1100"), Instant.parse("2026-10-02T00:00:00Z"));
        JsonNode discovery = JSON.readTree(site.calls.getFirst().body());
        assertThat(discovery.path("fields")).isEqualTo(JSON.readTree("[\"updated\"]"));
        assertThat(discovery.has("expand")).isFalse();
        assertThat(site.calls).hasSize(2);
        assertThat(JSON.readTree(site.calls.getLast().body()).path("jql").asText()).startsWith("parent in (\"PAY-1102\") AND updated >=");
        assertThat(issues).extracting(IssueSnapshot::key).containsExactly("PAY-1201");
    }

    @Test
    void discoveryPagesIncludeTheExactCutoffAndBatchOnlyChangedParents() {
        Instant cutoff = Instant.parse("2026-10-02T00:00:00Z");
        FakeSite site = new FakeSite().on("POST", "/rest/api/3/search/jql", c -> {
            JsonNode request = body(c);
            String jql = request.path("jql").asText();
            if (jql.equals("parent in (\"EP-1\") ORDER BY key")) {
                assertThat(request.has("expand")).isFalse();
                assertThat(request.path("fields").toString()).isEqualTo("[\"updated\"]");
                if (!request.has("nextPageToken")) {
                    return parentPage(0, 1, 52, cutoff.minusSeconds(1));
                }
                assertThat(request.path("nextPageToken").asText()).isEqualTo("1");
                return parentPage(1, 52, 52, cutoff);
            }
            assertThat(request.path("expand").asText()).isEqualTo("changelog");
            assertThat(request.path("fields").toString()).contains("customfield_10020", "worklog");
            if (jql.startsWith("key in")) {
                assertThat(jql).endsWith(" AND parent in (\"EP-1\") ORDER BY key").doesNotContain("\"T-0\"");
                if (jql.startsWith("key in (\"T-1\",")) {
                    assertThat(jql).contains("\"T-50\")").doesNotContain("\"T-51\"");
                    return parentPage(1, 51, 51, cutoff);
                }
                assertThat(jql).startsWith("key in (\"T-51\")");
                return parentPage(51, 52, 52, cutoff);
            }
            assertThat(jql).contains("AND updated >= \"-");
            return ok("{\"issues\":[]}");
        });
        var result = reader(site, new ArrayList<>()).measured(new JiraRequestStats()).search(List.of("EP-1"), cutoff);
        assertThat(result).extracting(IssueSnapshot::key).containsExactlyElementsOf(
                IntStream.range(1, 52).mapToObj(i -> "T-" + i).toList());
        assertThat(site.calls).hasSize(6);
    }

    @Test
    void anIncrementalReadAlsoReturnsTheIssuesWhoseParentIsNotTheStoredOne() {
        // Jira left "updated" of every issue as it was: only the parents tell that S-1 and T-2 moved
        FakeSite site = new FakeSite().on("POST", "/rest/api/3/search/jql", c -> {
            JsonNode request = body(c);
            String jql = request.path("jql").asText();
            boolean light = !request.has("expand");
            if (jql.equals("parent in (\"EP-1\") ORDER BY key")) {
                assertThat(request.path("fields").toString()).isEqualTo("[\"updated\",\"parent\"]");
                return ok("""
                        {"issues":[{"key":"T-1","fields":{"parent":{"key":"EP-1"},"updated":"2026-10-01T00:00:00Z"}},
                                   {"key":"T-2","fields":{"parent":{"key":"EP-1"},"updated":"2026-10-01T00:00:00Z"}}]}
                        """);
            }
            if (jql.equals("key in (\"T-2\") AND parent in (\"EP-1\") ORDER BY key")) {
                return ok("{\"issues\":[{\"key\":\"T-2\",\"fields\":{\"parent\":{\"key\":\"EP-1\"}}}]}");
            }
            if (jql.contains("updated >=")) { // S-4 was updated and moved: read once
                return ok("{\"issues\":[{\"key\":\"S-4\",\"fields\":{\"parent\":{\"key\":\"T-2\"}}}]}");
            }
            if (light) {
                assertThat(jql).isEqualTo("parent in (\"T-1\", \"T-2\") ORDER BY key");
                assertThat(request.path("fields").toString()).isEqualTo("[\"parent\"]");
                return ok("""
                        {"issues":[{"key":"S-1","fields":{"parent":{"key":"T-2"}}},{"key":"S-2","fields":{"parent":{"key":"T-2"}}},
                                   {"key":"S-3","fields":{"parent":{"key":"T-1"}}},{"key":"S-4","fields":{"parent":{"key":"T-2"}}}]}
                        """);
            }
            assertThat(jql).isEqualTo("key in (\"S-1\", \"S-3\") ORDER BY key");
            return ok("""
                    {"issues":[{"key":"S-1","fields":{"summary":"moved","parent":{"key":"T-2"}}},
                               {"key":"S-3","fields":{"summary":"not stored yet","parent":{"key":"T-1"}}}]}
                    """);
        });
        var changed = reader(site, new ArrayList<>()).changes(List.of("EP-1"), Instant.parse("2026-10-02T00:00:00Z"),
                Map.of("T-1", "EP-1", "T-2", "EP-2", "S-1", "T-1", "S-2", "T-2", "S-4", "T-1"));
        assertThat(changed).extracting(i -> i.key() + "/" + i.parentKey()).containsExactly("T-2/EP-1", "S-4/T-2", "S-1/T-2", "S-3/T-1");
        assertThat(site.calls).hasSize(5);
    }

    private static JsonNode body(Call call) {
        try {
            return JSON.readTree(call.body());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static HttpTransport.Response parentPage(int start, int end, int total, Instant updated) {
        var page = JSON.createObjectNode().put("isLast", end == total);
        if (end < total) {
            page.put("nextPageToken", String.valueOf(end));
        }
        var issues = page.putArray("issues");
        for (int i = start; i < end; i++) {
            issues.addObject().put("key", "T-" + i).putObject("fields").put("updated", updated.toString());
        }
        return ok(page.toString());
    }

    private static FakeSite unchangedParents(int count, Function<Call, HttpTransport.Response> children) {
        return new FakeSite().on("POST", "/rest/api/3/search/jql", c -> {
            JsonNode request = body(c);
            String jql = request.path("jql").asText();
            if (jql.equals("parent in (\"EP-1\") ORDER BY key")) {
                assertThat(request.has("expand")).isFalse();
                assertThat(request.path("fields").toString()).isEqualTo("[\"updated\"]");
                assertThat(request.path("maxResults").asInt()).isEqualTo(100);
                int start = request.path("nextPageToken").asInt();
                return parentPage(start, Math.min(count, start + 100), count, Instant.EPOCH);
            }
            assertThat(jql).startsWith("parent in (\"T-").contains("AND updated >= \"-");
            return children.apply(c);
        });
    }

    @Test
    void emptyIncrementalSearchUsesTwelveLightPagesAndTwentyFourChildRequests() {
        FakeSite site = unchangedParents(1185, c -> ok("{\"issues\":[]}"));
        var stats = new JiraRequestStats();
        assertThat(reader(site, new ArrayList<>()).measured(stats).search(List.of("EP-1"), Instant.now())).isEmpty();
        assertThat(site.calls.stream().map(JiraReaderTest::body).filter(b -> !b.has("expand"))).hasSize(12);
        assertThat(site.calls.stream().map(JiraReaderTest::body).filter(b -> b.has("expand"))).hasSize(24);
        assertThat(stats.snapshot()).isEqualTo(new JiraRequestStats.Snapshot(36, 0, 0, 0, 0));
    }

    @Test
    void incrementalSearchFiltersByRelativeUpdatedTime() {
        FakeSite site = searchSite(true)
                .on("GET", "/rest/api/3/issue/PAY-1213/worklog", c -> ok(fx("worklog_PAY-1213.json")))
                .on("GET", "/rest/api/3/issue/PAY-1213/changelog", c -> ok(fx("changelog_PAY-1213.json")));
        List<String> keys = new ArrayList<>();
        reader(site, new ArrayList<>()).search(List.of("PAY-1100"), Instant.parse("2026-10-02T00:00:00Z")).forEach(s -> keys.add(s.key()));
        assertThat(keys).doesNotContain("PAY-1102").contains("PAY-1201"); // the parent was last updated before `since`
    }

    @Test
    void chunksAndOverflowRequestsOverlapWithinTheSameLimitAndKeepOrder() {
        var chunks = new Overlap();
        var overflow = new Overlap();
        FakeSite site = unchangedParents(300, c -> {
            chunks.enter();
            int start = Integer.parseInt(body(c).path("jql").asText().split("\"")[1].substring(2));
            return ok("""
                    {"issues":[{"key":"S-%d","fields":{"worklog":{"total":1,"worklogs":[]}}},
                               {"key":"S-%d","fields":{},"changelog":{"total":1,"histories":[]}}]}
                    """.formatted(start, start + 1));
        });
        List<String> expected = new ArrayList<>();
        for (int i = 0; i < 300; i += 50) {
            expected.add("S-" + i);
            expected.add("S-" + (i + 1));
            site.on("GET", "/rest/api/3/issue/S-" + i + "/worklog", c -> {
                overflow.enter();
                return ok("{\"total\":1,\"worklogs\":[{\"author\":{\"accountId\":\"a\"}}]}");
            });
            site.on("GET", "/rest/api/3/issue/S-" + (i + 1) + "/changelog", c -> {
                overflow.enter();
                return ok("{\"isLast\":true,\"values\":[{\"created\":\"2026-10-02T00:00:00Z\",\"items\":[]}]}");
            });
        }
        var stats = new JiraRequestStats();
        var issues = reader(site, new ArrayList<>()).measured(stats).search(List.of("EP-1"), Instant.now());
        assertThat(issues).extracting(IssueSnapshot::key).containsExactlyElementsOf(expected);
        assertThat(chunks.peak.get()).isEqualTo(4);
        assertThat(overflow.peak.get()).isEqualTo(4);
        assertThat(stats.snapshot().requests()).isEqualTo(3 + 6 + 12);
    }

    private static final class Overlap {
        final CountDownLatch ready = new CountDownLatch(4);
        final AtomicInteger active = new AtomicInteger();
        final AtomicInteger peak = new AtomicInteger();

        void enter() {
            peak.accumulateAndGet(active.incrementAndGet(), Math::max);
            ready.countDown();
            await(ready);
            active.decrementAndGet();
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(5, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }

    @Test
    void authFailureInAChunkCancelsOutstandingWorkAndIsNotRetried() {
        CountDownLatch waiting = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);
        FakeSite site = unchangedParents(100, c -> {
            if (c.body().contains("T-50")) {
                await(waiting);
                return status(403);
            }
            waiting.countDown();
            try {
                Thread.sleep(5000);
                throw new AssertionError("worker was not cancelled");
            } catch (InterruptedException e) {
                interrupted.countDown();
                Thread.currentThread().interrupt();
                return ok("{\"issues\":[]}");
            }
        });
        var stats = new JiraRequestStats();
        var measured = reader(site, new ArrayList<>()).measured(stats);
        assertThatThrownBy(() -> measured.search(List.of("EP-1"), Instant.now())).isInstanceOf(JiraAuthError.class);
        assertThat(interrupted.getCount()).isZero();
        assertThat(stats.snapshot()).isEqualTo(new JiraRequestStats.Snapshot(3, 0, 0, 0, 0));
    }

    @Test
    void countsEveryAttemptIncludingTimeoutsAndExcludesTheOriginalReader() {
        AtomicInteger attempts = new AtomicInteger();
        List<Double> sleeps = new ArrayList<>();
        var base = new JiraCloudReader(() -> CFG, sleeps::add, (method, uri, headers, payload) -> switch (attempts.incrementAndGet()) {
            case 1 -> new HttpTransport.Response(429, Map.of("Retry-After", "3"), "");
            case 2 -> status(503);
            case 3 -> throw new HttpTimeoutException("timeout");
            default -> ok("{}");
        });
        var stats = new JiraRequestStats();
        assertThat(base.measured(stats).withFields(List.of()).testConnection()).isTrue();
        assertThat(base.testConnection()).isTrue();
        assertThat(sleeps).hasSize(3);
        assertThat(sleeps.getFirst()).isBetween(2.0, 3.0);
        assertThat(sleeps.subList(1, 3)).containsExactly(2.0, 4.0);
        assertThat(stats.snapshot()).isEqualTo(new JiraRequestStats.Snapshot(4, 3, 1, 1, 1));
    }

    @Test
    void rateLimitPausesOtherWorkersBeforeTheirNextPage() {
        CountDownLatch secondStarted = new CountDownLatch(1);
        CountDownLatch retryWaiting = new CountDownLatch(1);
        CountDownLatch bothWaiting = new CountDownLatch(2);
        AtomicInteger attempts = new AtomicInteger();
        FakeSite site = unchangedParents(100, c -> {
            if (c.body().contains("T-50")) {
                if (!body(c).has("nextPageToken")) {
                    secondStarted.countDown();
                    await(retryWaiting);
                    return ok("""
                            {"issues":[],"isLast":false,"nextPageToken":"more"}
                            """);
                }
            } else if (attempts.incrementAndGet() == 1) {
                await(secondStarted);
                return new HttpTransport.Response(429, Map.of("retry-after", "20"), "");
            }
            assertThat(bothWaiting.getCount()).isZero();
            return ok("{\"issues\":[]}");
        });
        var reader = new JiraCloudReader(() -> CFG, seconds -> {
            assertThat(seconds).isBetween(10.0, 20.0);
            retryWaiting.countDown();
            bothWaiting.countDown();
            await(bothWaiting);
        }, site);
        var stats = new JiraRequestStats();
        assertThat(reader.measured(stats).withFields(CFG.fields()).search(List.of("EP-1"), Instant.now())).isEmpty();
        assertThat(stats.snapshot()).isEqualTo(new JiraRequestStats.Snapshot(5, 1, 1, 0, 0));
    }

    @Test
    void exhaustedRetriesCountTheTerminalServerError() {
        FakeSite site = unchangedParents(1, c -> status(503));
        var stats = new JiraRequestStats();
        var reader = reader(site, new ArrayList<>()).measured(stats);
        assertThatThrownBy(() -> reader.search(List.of("EP-1"), Instant.now())).isExactlyInstanceOf(JiraError.class)
                .hasMessageContaining("503");
        assertThat(stats.snapshot()).isEqualTo(new JiraRequestStats.Snapshot(6, 4, 0, 5, 0));
    }

    @Test
    void rateLimitIsRetriedAfterTheServerDelay() {
        int[] n = {0};
        FakeSite site = new FakeSite().on("GET", "/rest/api/3/myself", c -> n[0]++ == 0
                ? new HttpTransport.Response(429, Map.of("Retry-After", "2"), "") : ok("{\"accountId\": \"x\"}"));
        List<Double> sleeps = new ArrayList<>();
        assertThat(reader(site, sleeps).testConnection()).isTrue();
        assertThat(sleeps).containsExactly(2.0);
    }

    @Test
    void serverErrorsBackOffThenGiveUp() {
        FakeSite site = new FakeSite().on("GET", "/rest/api/3/issue/PAY-1", c -> status(503));
        List<Double> sleeps = new ArrayList<>();
        assertThatThrownBy(() -> reader(site, sleeps).findIssue("PAY-1")).isInstanceOf(JiraError.class)
                .hasMessage("503 Service Unavailable from Jira after 5 attempts");
        assertThat(sleeps).containsExactly(1.0, 2.0, 4.0, 8.0);
    }

    @Test
    void rejectedCredentialsRaiseAuthErrorAndFailConnectionTest() {
        FakeSite site = new FakeSite().on("POST", "/rest/api/3/search/jql", c -> status(401)).on("GET", "/rest/api/3/myself", c -> status(401));
        assertThatThrownBy(() -> reader(site, new ArrayList<>()).search(List.of("PAY-1100"), null)).isInstanceOf(JiraAuthError.class)
                .hasMessage("401 Unauthorized: check the account email and API token");
        assertThat(reader(site, new ArrayList<>()).testConnection()).isFalse();
    }

    @Test
    void findEpicOnlyReturnsEpics() {
        FakeSite site = new FakeSite().on("GET", "/rest/api/3/issue/PAY-1100", c -> ok(fx("epic_PAY-1100.json")))
                .on("GET", "/rest/api/3/issue/PAY-1201", c -> ok(fx("story_PAY-1201.json")));
        JiraCloudReader r = reader(site, new ArrayList<>());
        assertThat(r.findEpic("PAY-1100")).contains(new EpicSnapshot("PAY-1100", "PAY", "Payment flow revision", "2026-11-20"));
        assertThat(r.findEpic("PAY-1201")).isEmpty();
        assertThat(r.findEpic("PAY-9")).isEmpty();
    }

    @Test
    void requestsUseBasicAuth() {
        FakeSite site = new FakeSite().on("GET", "/rest/api/3/myself", c -> ok("{}"));
        reader(site, new ArrayList<>()).testConnection();
        assertThat(site.calls.get(0).headers().get("Authorization")).startsWith("Basic ");
    }

    @Test
    void listFieldsReadsTheFieldCatalog() {
        FakeSite site = new FakeSite().on("GET", "/rest/api/3/field", c -> ok("""
                [{"id": "customfield_10020", "name": "Planned Start", "schema": {"type": "date"}},
                 {"id": "timeoriginalestimate", "name": "Original estimate", "schema": {"type": "number"}},
                 {"id": "summary", "name": "Summary", "schema": {"type": "string"}},
                 {"id": "issuekey", "name": "Key"}]"""));
        Map<String, JiraField> fields = new HashMap<>();
        reader(site, new ArrayList<>()).listFields().forEach(f -> fields.put(f.id(), f));
        assertThat(fields.get("customfield_10020")).isEqualTo(new JiraField("customfield_10020", "Planned Start", "date"));
        assertThat(fields.get("issuekey").type()).isEmpty();
    }

    @Test
    void missingSiteUrlIsAJiraError() {
        JiraCloudReader r = new JiraCloudReader(() -> new JiraConfig("", "", "", List.of()), s -> { }, new FakeSite());
        assertThatThrownBy(() -> r.findEpic("PAY-1")).isInstanceOf(JiraError.class).hasMessage("Jira site URL is not configured");
        assertThat(r.testConnection()).isFalse();
    }
}
