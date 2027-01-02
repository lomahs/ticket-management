package tracker.adapters.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.DemoTest;
import tracker.application.ports.AccessRepository;
import tracker.application.ports.AnkenMemberRepository;
import tracker.application.ports.MemberRepository;
import tracker.application.ports.TestingRepository;
import tracker.domain.testing.TestCase;
import tracker.domain.AccessStatus;
import tracker.domain.AnkenScopeSetting;
import tracker.domain.Member;
import tracker.domain.Permission;
import tracker.domain.Role;

/** The Testing endpoints over HTTP; `an` is a BA of PAY-1100, `pia` a PIM of PAY-1100, minh the admin. */
@DemoTest
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class ApiTestingTest extends ApiTestSupport {
    static final String AN = "an.nguyen@acme.vn";
    static final String PIM = "pia@acme.vn";
    static final String BASE = "/api/v1/testing";

    @Autowired MemberRepository members;
    @Autowired AccessRepository access;
    @Autowired AnkenMemberRepository ankenMembers;

    @BeforeEach
    void pim() {
        String now = Instant.now().toString();
        members.save(new Member("pia", "Pia", "Pia Planner", Role.PIM, "VN", "#abcdef", PIM, Permission.USER, false, "acc-pia"));
        access.saveStatus("pia", AccessStatus.ACTIVE);
        access.saveAnkenScope("pia", AnkenScopeSetting.MEMBERS);
        ankenMembers.add("PAY-1100", "pia", "test", now);
    }

    static final String GROUPS = "/api/v1/testing-groups";

    @Test
    void combinedReportCountsOnlyVisibleAnken(@Autowired TestingRepository repo) throws Exception {
        var epics = List.of("PAY-1100", "PAY-1300", "PAY-1420", "PAY-0980");
        String now = Instant.now().toString();
        ankenMembers.add(epics.get(2), "pia", "test", now);
        for (int i = 0; i < epics.size(); i++) {
            var cases = java.util.stream.IntStream.rangeClosed(1, 10 * (i + 1))
                    .mapToObj(n -> new TestCase("Login", "Phone", n, "" + n, "FPT", "OK", "2026-10-01", "an", "", "")).toList();
            repo.setPhase(repo.upload(epics.get(i), "Same.xlsx", 1, cases, "Pia", now), "Prepare");
        }
        var created = call(json(post(GROUPS), Map.of("name", " Release A ", "epics", epics)));
        assertThat(created.status()).as(created.text()).isEqualTo(201);
        String path = GROUPS + "/" + created.json().get("id").asLong();
        JsonNode all = call(get(path + "/summary")).json();
        assertThat(all.get("files")).extracting(f -> f.get("epic").asText()).containsExactlyElementsOf(epics);
        assertThat(all.get("files")).extracting(f -> f.get("id").asLong()).doesNotHaveDuplicates();
        assertThat(all.findValues("total")).extracting(JsonNode::asInt).containsExactly(10, 20, 30, 40);
        assertThat(call(get(path + "/daily").with(as(PIM))).json().get("rows")).hasSize(2);
        assertThat(call(get(path + "/cases?epic=PAY-1420&status=OK").with(as(PIM))).json()).hasSize(30);
        assertThat(call(get(path + "/cases").with(as(PIM))).json()).hasSize(40);
        assertThat(call(get(path + "/burndown").with(as(PIM))).json().at("/chart/total").asInt()).isZero();
        var mine = call(get(path + "/summary").with(as(PIM)));
        assertThat(mine.text()).doesNotContain("PAY-1300", "PAY-0980");
        assertThat(mine.json().findValues("total")).extracting(JsonNode::asInt).containsExactly(10, 30);
    }

    @Test
    void reportGroupAccessAndValidation() throws Exception {
        var body = Map.of("name", "Private", "epics", List.of("PAY-1300", "PAY-1420"));
        problem(call(json(post(GROUPS), body).with(as(PIM))), 403, "forbidden");
        for (var invalid : List.of(List.of("PAY-1100"), List.of("PAY-1100", "PAY-1100"), List.of("PAY-1100", "draft-1"),
                List.of("PAY-1100", "UNKNOWN-1"))) {
            problem(call(json(post(GROUPS), Map.of("name", "Invalid", "epics", invalid))), 422, "invalid");
        }
        var created = call(json(post(GROUPS), body)).json();
        var path = GROUPS + "/" + created.get("id").asLong();
        problem(call(json(post(GROUPS), body)), 409, "conflict");
        problem(call(json(put(path), body).with(as(PIM))), 403, "forbidden");
        problem(call(delete(path).with(as(PIM))), 403, "forbidden");
        assertThat(call(get(GROUPS).with(as(PIM))).json()).isEmpty();
        for (var resource : List.of("summary", "daily", "cases", "burndown")) {
            var error = problem(call(get(path + "/" + resource).with(as(PIM))), 404, "not_found");
            assertThat(error.findValuesAsText("field")).containsExactly("group");
        }
        var update = Map.of("name", " Release B ", "epics", List.of("PAY-1420", "PAY-1100"));
        assertThat(call(json(put(path), update)).json().get("name").asText()).isEqualTo("Release B");
        var list = call(get(GROUPS).with(as(PIM))).json();
        assertThat(list.at("/0/members")).hasSize(1);
        assertThat(list.at("/0/members/0/key").asText()).isEqualTo("PAY-1100");
        problem(call(get(path + "/cases?epic=PAY-1420").with(as(PIM))), 404, "not_found");
        assertThat(call(delete(path)).status()).isEqualTo(204);
        problem(call(get(path + "/summary")), 404, "not_found");
    }

    @Test
    void manageScopeRequiresTestingWriteAndAVisibleAnken() throws Exception {
        String path = BASE + "/PAY-1100";
        String endpoint = path + "/scope";
        var off = Map.of("manage", false);
        assertThat(call(get(path + "/source").with(as(AN))).json().get("manage_scope").booleanValue()).isTrue();
        problem(call(json(put(endpoint), off).with(as(AN))), 403, "forbidden");
        problem(call(json(put(BASE + "/PAY-1300/scope"), off).with(as(PIM))), 404, "not_found");
        problem(call(json(put(endpoint), Map.of()).with(as(PIM))), 400, "invalid");
        var changed = call(json(put(endpoint), off).with(as(PIM)));
        assertThat(changed.status()).isEqualTo(200);
        assertThat(changed.json().get("manage_scope").booleanValue()).isFalse();
        var summary = call(get(path + "/summary").with(as(AN))).json();
        assertThat(summary.get("manage_scope").booleanValue()).isFalse();
        assertThat(summary.at("/scopes/0/key").asText()).isEqualTo("ALL");
        assertThat(call(json(put(endpoint), Map.of("manage", true))).json().get("manage_scope").booleanValue()).isTrue();
    }

    @Test
    void aBaReadsButCannotUpload() throws Exception {
        assertThat(call(get(BASE + "/PAY-1100/summary").with(as(AN))).status()).isEqualTo(200);
        assertThat(call(get(BASE + "/PAY-1100/source").with(as(AN))).status()).isEqualTo(200);
        problem(call(json(post(BASE + "/PAY-1100/upload"), Map.of("files", List.of())).with(as(AN))), 403, "forbidden");
        problem(call(post(BASE + "/PAY-1100/load").with(as(AN))), 403, "forbidden");
    }

    @Test
    void trackingRequiresWriteAndScopeAndExcludedFilesAreRejectedBeforeWork() throws Exception {
        String path = BASE + "/PAY-1100";
        JsonNode source = call(post(path + "/load").with(as(PIM))).json();
        JsonNode files = source.get("files");
        String name = files.get(1).get("name").asText();
        var body = Map.of("name", name);
        for (String action : List.of("/untrack", "/track")) {
            problem(call(json(post(path + action), body).with(as(AN))), 403, "forbidden");
            problem(call(json(post(BASE + "/PAY-1300" + action), body).with(as(PIM))), 404, "not_found");
            problem(call(json(post(path + action), Map.of("name", "./" + name)).with(as(PIM))), 422, "invalid");
        }
        Res deleted = call(json(post(path + "/untrack"), body).with(as(PIM)));
        assertThat(deleted.json().at("/files/1/state").asText()).isEqualTo("untracked");
        var mixed = List.of(files.get(0).get("name").asText(), name);
        problem(call(json(post(path + "/upload"), Map.of("files", mixed)).with(as(PIM))), 422, "invalid");
        for (boolean apply : List.of(false, true)) {
            problem(call(json(post(path + "/clear"), Map.of("files", mixed, "apply", apply)).with(as(PIM))), 422, "invalid");
        }
        for (String route : List.of("/tool-data", "/runs/tool-data")) {
            for (String op : List.of("create", "check", "update")) {
                Res r = call(json(post(path + route), Map.of("files", mixed, "operation", op)).with(as(PIM)));
                assertThat(problem(r, 422, "invalid").get("detail").asText()).contains(name + " is not tracked");
            }
        }
        assertThat(call(get(path + "/runs/current").with(as(PIM))).status()).isEqualTo(204);
        assertThat(call(json(post(path + "/track"), body).with(as(PIM))).json().at("/files/1/state"))
                .isEqualTo(files.get(1).get("state"));
    }

    @Test
    void runsAreScopedToWritersAndReconnectByAnken() throws Exception {
        String path = BASE + "/PAY-1100/runs";
        problem(call(get(path + "/current").with(as(AN))), 403, "forbidden");
        problem(call(post(path + "/load").with(as(AN))), 403, "forbidden");
        problem(call(get(BASE + "/PAY-1300/runs/current").with(as(PIM))), 404, "not_found");
        assertThat(call(get(path + "/current").with(as(PIM))).status()).isEqualTo(204);
        Res start = call(post(path + "/load").with(as(PIM)));
        assertThat(start.status()).isEqualTo(202);
        String id = start.json().get("run_id").asText();
        assertThat(id).isNotBlank();
        await().untilAsserted(() -> {
            Res current = call(get(path + "/current").with(as(PIM)));
            assertThat(current.status()).isEqualTo(200);
            assertThat(current.json().get("run_id").asText()).isEqualTo(id);
            assertThat(current.json().get("running").asBoolean()).isFalse();
            assertThat(current.json().get("completed").asInt()).isEqualTo(10);
        });
        var file = java.util.stream.StreamSupport.stream(call(get(path + "/current").with(as(PIM))).json().path("files").spliterator(), false)
                .map(f -> f.path("file").asText()).filter(f -> f.startsWith("ITA/")).findFirst().orElseThrow();
        var request = Map.of("files", List.of(file), "operation", "check");
        problem(call(json(post(path + "/tool-data"), request).with(as(AN))), 403, "forbidden");
        problem(call(json(post(path + "/tool-data"), Map.of("files", List.of(), "operation", "check")).with(as(PIM))), 400, "invalid");
        problem(call(json(post(path + "/tool-data"), Map.of("files", List.of(file), "apply", true)).with(as(PIM))), 400, "invalid");
        problem(call(json(post(path + "/tool-data"), Map.of("files", List.of(file), "operation", 0)).with(as(PIM))), 400, "invalid");
        Res check = call(json(post(path + "/tool-data"), request).with(as(PIM)));
        assertThat(check.status()).isEqualTo(202);
        assertThat(check.json().get("run_id").asText()).isNotEqualTo(id);
        await().until(() -> !call(get(path + "/current").with(as(PIM))).json().get("running").asBoolean());
        var run = call(get(path + "/current").with(as(PIM))).json();
        assertThat(run.has("results")).isFalse();
        // the demo samples' TOOL_DATA matches their sheets under the shipped labels
        assertThat(run.path("failed").asInt()).isZero();
        assertThat(run.at("/files/0/issues")).isEmpty();
        assertThat(call(json(post(BASE + "/PAY-1100/tool-data"), request).with(as(PIM))).json()).isEqualTo(run.path("files"));
        var forced = Map.of("files", List.of(file), "operation", "check", "force", true);
        assertThat(call(json(post(path + "/tool-data"), forced).with(as(PIM))).status()).isEqualTo(202);
        await().until(() -> !call(get(path + "/current").with(as(PIM))).json().get("running").asBoolean());
        assertThat(call(get(path + "/current").with(as(PIM))).json().path("files")).isEqualTo(run.path("files"));
        assertThat(call(json(post(BASE + "/PAY-1100/tool-data"), forced).with(as(PIM))).json()).isEqualTo(run.path("files"));
    }

    @Test
    void deviceFamiliesBelongToOneAnkenUntilReset() throws Exception {
        String a = BASE + "/PAY-1100/config";
        String b = BASE + "/PAY-1300/config";
        String shared = BASE + "/config";
        String name = "/device_groups";
        var original = call(get(shared)).json().at(name);
        var devices = Map.of("families", List.of(Map.of("key", "Mobile", "match", List.of("phone"))));
        var saved = call(json(put(a + name), devices));
        assertThat(saved.status()).as(saved.text()).isEqualTo(200);
        assertThat(saved.json().at("/own/0").asText()).isEqualTo("device_groups");
        assertThat(call(get(a)).json().at("/settings" + name).asText()).contains("Mobile");
        assertThat(call(get(b)).json().at("/settings" + name)).isEqualTo(original);
        assertThat(call(get(shared)).json().at(name)).isEqualTo(original);
        var reset = call(delete(a + name)).json();
        assertThat(reset.path("own")).isEmpty();
        assertThat(reset.at("/settings" + name)).isEqualTo(original);
        var edited = call(json(put(shared + name), devices)).json().at(name);
        assertThat(edited.asText()).contains("Mobile");
        assertThat(call(get(a)).json().at("/settings" + name)).isEqualTo(edited);
    }

    @Test
    void configAccessAndGroupPreview() throws Exception {
        String path = BASE + "/PAY-1100/config";
        String preview = GROUPS + "/settings-preview?epics=PAY-1300&epics=PAY-1100";
        var devices = Map.of("families", List.of());
        problem(call(json(put(path + "/device_groups"), devices).with(as(PIM))), 403, "forbidden");
        problem(call(delete(path + "/device_groups").with(as(PIM))), 403, "forbidden");
        problem(call(get(BASE + "/PAY-1300/config").with(as(PIM))), 404, "not_found");
        problem(call(delete(BASE + "/draft-1/config/device_groups")), 404, "not_found");
        problem(call(get(preview).with(as(PIM))), 403, "forbidden");
        assertThat(call(json(put(path + "/device_groups"), devices)).status()).isEqualTo(200);
        var impact = call(get(preview)).json();
        assertThat(impact.path("source").asText()).isEqualTo("PAY-1300");
        assertThat(impact.at("/changed/0").asText()).isEqualTo("PAY-1100");
        call(json(post(GROUPS), Map.of("name", "Release", "epics", List.of("PAY-1100", "PAY-1300"))));
        assertThat(call(get(path)).json().at("/group/name").asText()).isEqualTo("Release");
        assertThat(call(get(path).with(as(PIM))).json().path("group").isNull()).isTrue();
    }

    @Test
    void onlyAdminsSaveTheConfig() throws Exception {
        String statuses = call(get(BASE + "/config").with(as(PIM))).json().get("result_status").asText();
        JsonNode body = JSON.readTree(statuses);
        problem(call(json(put(BASE + "/config/result_status"), body).with(as(PIM))), 403, "forbidden");
        Res ok = call(json(put(BASE + "/config/result_status"), body));
        assertThat(ok.status()).as(ok.text()).isEqualTo(200);
        problem(call(json(put(BASE + "/config/result_status"), Map.of("statuses", List.of()))), 422, "invalid");
    }

    @Test
    void fileShowsOnlyItsUploadedCasesWithinTheAnken(@Autowired TestingRepository repo) throws Exception {
        String path = BASE + "/PAY-1100/files/";
        String at = Instant.now().toString();
        var cases = List.of(new TestCase("Login", "Phone", 3, "1", "FPT", "NG", null, "an", "", ""));
        long id = repo.upload("PAY-1100", "A.xlsx", 1, cases, "Pia", at);
        repo.upload("PAY-1100", "B.xlsx", 1, cases, "Pia", at);
        long other = repo.upload("PAY-1300", "A.xlsx", 1, cases, "Pia", at);
        long empty = repo.upload("PAY-1100", "Empty.xlsx", 0, List.of(), "Pia", at);
        Res response = call(get(path + id).with(as(AN)));
        assertThat(response.status()).as(response.text()).isEqualTo(200);
        JsonNode view = response.json();
        assertThat(view.at("/file/id").asLong()).isEqualTo(id);
        assertThat(view.get("cases")).hasSize(1);
        assertThat(view.at("/cases/0/file_id").asLong()).isEqualTo(id);
        assertThat(view.at("/rows/0/counts/NG").asInt()).isOne();
        assertThat(view.get("needs_reason")).isNotEmpty();
        JsonNode metadata = call(get(BASE + "/PAY-1100/summary?metadata=true").with(as(AN))).json();
        assertThat(metadata.get("files")).hasSize(3);
        assertThat(metadata.get("needs_reason")).isEqualTo(view.get("needs_reason"));
        assertThat(metadata.at("/files/0/uploaded_at").asText()).isEqualTo(at);
        assertThat(view.at("/file/uploaded_by").asText()).isEqualTo("Pia");
        assertThat(metadata.get("rows")).isEmpty();
        JsonNode filtered = call(get(BASE + "/PAY-1100/cases?file=" + id + "&status=NG").with(as(AN))).json();
        assertThat(filtered).hasSize(1);
        assertThat(filtered.at("/0/file_id").asLong()).isEqualTo(id);
        assertThat(call(get(BASE + "/PAY-1100/cases?file=" + other).with(as(AN))).json()).isEmpty();
        JsonNode blank = call(get(path + empty).with(as(AN))).json();
        assertThat(blank.get("cases")).isEmpty();
        assertThat(blank.get("rows")).isEmpty();
        problem(call(get(path + other).with(as(AN))), 404, "not_found");
        problem(call(get(path + (empty + 1)).with(as(AN))), 404, "not_found");
    }

    @Test
    void phaseWritesRequireAccessAndAnExplicitPhaseOrNull(@Autowired TestingRepository repo) throws Exception {
        long id = repo.upload("PAY-1100", "A.xlsx", 1, List.of(), "Lan", "then");
        String path = BASE + "/PAY-1100/files/phase";
        String phase = call(get(BASE + "/PAY-1100/source").with(as(AN))).json().at("/phases/0").asText();
        var body = Map.of("files", List.of(id), "phase", phase);
        problem(call(json(put(path), body).with(as(AN))), 403, "forbidden");
        problem(call(json(put(BASE + "/PAY-1300/files/phase"), body).with(as(PIM))), 404, "not_found");
        problem(call(json(put(path), Map.of("files", List.of(id))).with(as(PIM))), 400, "invalid");
        problem(call(json(put(path), Map.of("files", List.of(), "phase", phase)).with(as(PIM))), 400, "invalid");
        assertThat(call(json(put(path), body).with(as(PIM))).json().at("/files/0/phase").asText()).isEqualTo(phase);
        var clear = new java.util.HashMap<String, Object>(body);
        clear.put("phase", null);
        assertThat(call(json(put(path), clear).with(as(PIM))).status()).isEqualTo(200);
        assertThat(repo.files("PAY-1100").getFirst().phase()).isNull();
    }

    @Test
    void removingFilesRequiresWriteAccessAndAtLeastOneFile(@Autowired TestingRepository repo) throws Exception {
        long a = repo.upload("PAY-1100", "Gone_A.xlsx", 1, List.of(), "Lan", "then");
        long b = repo.upload("PAY-1100", "Gone_B.xlsx", 1, List.of(), "Lan", "then");
        long kept = repo.upload("PAY-1100", "Gone_C.xlsx", 1, List.of(), "Lan", "then");
        String path = BASE + "/PAY-1100/files/remove";
        var body = Map.of("files", List.of(a, b));
        problem(call(json(post(path), body).with(as(AN))), 403, "forbidden");
        problem(call(json(post(BASE + "/PAY-1300/files/remove"), body).with(as(PIM))), 404, "not_found");
        problem(call(json(post(path), Map.of("files", List.of())).with(as(PIM))), 400, "invalid");
        assertThat(repo.files("PAY-1100")).hasSize(3);
        assertThat(call(json(post(path), body).with(as(PIM))).status()).isEqualTo(200);
        assertThat(repo.files("PAY-1100")).extracting(TestingRepository.TestFile::id).containsExactly(kept);
    }

    @Test
    void demoFolderLoadsAndUploads() throws Exception {
        assertThat(call(get(BASE + "/PAY-1100/source").with(as(PIM))).json().get("path").asText()).contains("PAY-1100");
        Res loaded = call(post(BASE + "/PAY-1100/load").with(as(PIM)));
        assertThat(loaded.status()).as(loaded.text()).isEqualTo(200);
        JsonNode files = loaded.json().get("files");
        assertThat(files).hasSize(10);
        files.forEach(f -> {
            assertThat(f.get("state").asText()).as(f.toString()).isEqualTo("new");
            // the samples have TOOL_DATA and cases; the others have none until Create TOOL_DATA
            String name = f.get("name").asText();
            boolean sample = name.startsWith("ITA/");
            assertThat(f.get("same_name").isArray()).isTrue();
            assertThat(f.get("same_name")).isEmpty();
            assertThat(f.get("counted_file").isNull()).isTrue();
            assertThat(f.get("has_tool_data").asBoolean()).as(f.toString()).isEqualTo(sample);
            assertThat(f.get("cases").asInt() > 0).as(f.toString()).isEqualTo(sample);
        });

        Res up = call(json(post(BASE + "/PAY-1100/upload"), Map.of("files", List.of())).with(as(PIM)));
        assertThat(up.status()).as(up.text()).isEqualTo(200);
        assertThat(call(get(BASE + "/PAY-1100/summary").with(as(AN))).json().get("rows")).isEmpty();
        // no file has a Phase yet: every phase of Summary, Daily and Detail is empty
        assertThat(call(get(BASE + "/PAY-1100/daily").with(as(AN))).json().get("rows")).isEmpty();
        assertThat(call(get(BASE + "/PAY-1100/cases?status=OK").with(as(AN))).json()).isEmpty();
        assertThat(call(get(BASE + "/PAY-1100/functions").with(as(AN))).json()).isEmpty();
        assertThat(call(get(BASE + "/PAY-1100/burndown").with(as(AN))).json().get("chart").get("total").asInt()).isZero();
    }

    @Test
    void unknownConfigNameIs404() throws Exception {
        problem(call(json(put(BASE + "/config/nope"), Map.of("a", 1))), 404, "not_found");
    }

    @Test
    void anAnkenTheViewerDoesNotSeeIs404() throws Exception {
        problem(call(get(BASE + "/PAY-1300/summary").with(as(PIM))), 404, "not_found");
    }

    @Test
    void loadAndWorkbookActionsNeedNoRevision() throws Exception {
        String path = BASE + "/PAY-1100";
        var loaded = call(post(path + "/load")).json();
        assertThat(loaded.has("revision")).isFalse();
        assertThat(call(json(post(path + "/upload"), Map.of("files", List.of()))).status()).isEqualTo(200);
    }

}
