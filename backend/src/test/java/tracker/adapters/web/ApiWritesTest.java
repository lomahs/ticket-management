package tracker.adapters.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import tracker.application.service.DetailPlanImportService;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.annotation.DirtiesContext;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.DemoTest;

/** API calls that change data; each test starts from fresh demo data. */
@DemoTest
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class ApiWritesTest extends ApiTestSupport {

    @Test
    void ticketReviewApplyAndPlanningPush() throws Exception {
        JsonNode pv = call(json(post("/api/v1/tickets/PAY-1213/changes/preview"), Map.of("status", "R", "estimate_h", 6))).json();
        assertThat(pv.get("changes").toString()).contains("\"field\":\"status\"", "\"after\":\"R\"", "\"field\":\"estimate\"",
                "\"jira_field\":\"timetracking.originalEstimate\"");
        assertThat(pv.get("requests").get(1).get("path").asText()).isEqualTo("/rest/api/3/issue/PAY-1213/transitions");
        assertThat(call(json(patch("/api/v1/tickets/PAY-1213"), Map.of("changes", pv.get("changes")))).json().get("card").get("status").asText())
                .isEqualTo("R");
        problem(call(json(patch("/api/v1/tickets/PAY-1213"), Map.of("changes", pv.get("changes")))), 409, "conflict"); // already applied
        JsonNode log = call(get("/api/v1/admin/jira-log")).json();
        assertThat(log.get(0).get("source").asText()).isEqualTo("ticket_panel");
        assertThat(log.get(0).get("key").asText()).as(log.get(0).toString()).isEqualTo("PAY-1213");
        assertThat(call(get("/api/v1/admin/jira-log").param("failed", "true")).json().get(0).get("error").asText()).startsWith("Not sent");
        Res r = call(json(post("/api/v1/planning/push"),
                Map.of("changes", List.of(Map.of("key", "PAY-1262", "start", "2026-10-12", "member_id", "binh")))));
        assertThat(r.text()).isEqualTo("{\"keys\":[\"PAY-1262\"]}");
    }

    @Test
    void putStepWeightsForAnAnkenKeepsTheDefault() throws Exception {
        Map<String, Object> w = Map.of("create", 1.0, "balr", 0.5, "fixb", 0.3, "jmr", 0.25, "fixj", 0.2);
        JsonNode saved = call(json(put("/api/v1/settings/step-weights").param("anken", "PAY-1100"), Map.of("weights", w,
                "day_split", Map.of("create", 1, "fix", 1)))).json();
        assertThat(saved.get("own").asBoolean()).isTrue();
        assertThat(saved.get("day_split").get("fix").asDouble()).isEqualTo(1.0);
        // a save without day_split keeps it
        assertThat(call(json(put("/api/v1/settings/step-weights").param("anken", "PAY-1100"), Map.of("weights", w))).json()
                .get("day_split").get("create").asDouble()).isEqualTo(1.0);
        assertThat(call(get("/api/v1/settings/step-weights")).json().get("day_split").get("create").asDouble()).isEqualTo(2.0);
        problem(call(json(put("/api/v1/settings/step-weights"), Map.of("weights", w, "day_split", Map.of("create", 0, "fix", 0)))),
                422, "invalid");
        JsonNode mine = call(get("/api/v1/settings/step-weights").param("anken", "PAY-1100")).json();
        assertThat(mine.get("weights").get("balr").asDouble()).isEqualTo(0.5);
        JsonNode def = call(get("/api/v1/settings/step-weights")).json();
        assertThat(def.get("weights").get("balr").asDouble()).isEqualTo(0.25);
        assertThat(def.get("own").asBoolean()).isFalse();
        JsonNode reset = call(delete("/api/v1/settings/step-weights").param("anken", "PAY-1100")).json();
        assertThat(reset.get("own").asBoolean()).isFalse();
        assertThat(reset.get("weights").get("balr").asDouble()).isEqualTo(0.25);
    }

    @Test
    void stepWeightsKeepWhoReportsEachStep() throws Exception {
        Map<String, Object> w = Map.of("create", 1.0, "balr", 0.25, "fixb", 0.3, "jmr", 0.25, "fixj", 0.2);
        JsonNode def = call(get("/api/v1/settings/step-weights")).json().get("reporter");
        assertThat(List.of(def.get("create").asText(), def.get("balr").asText(), def.get("fixb").asText(), def.get("jmr").asText(),
                def.get("fixj").asText())).containsExactly("PIM", "PIM", "BAL", "BAL", "BAL");
        JsonNode saved = call(json(put("/api/v1/settings/step-weights").param("anken", "PAY-1100"), Map.of("weights", w,
                "reporter", Map.of("fixj", "BA")))).json();
        assertThat(saved.get("reporter").get("fixj").asText()).isEqualTo("BA");
        assertThat(saved.get("reporter").get("create").asText()).isEqualTo("PIM"); // the others are kept
        problem(call(json(put("/api/v1/settings/step-weights"), Map.of("weights", w, "reporter", Map.of("create", "JM")))), 422, "invalid");
    }

    @Test
    void stepWeightsRejectMissingOrNegative() throws Exception {
        JsonNode missing = problem(call(json(put("/api/v1/settings/step-weights"),
                Map.of("weights", Map.of("create", 1.0, "balr", 0.25, "fixb", 0.3, "jmr", 0.25)))), 422, "invalid");
        assertThat(missing.toString()).contains("weights.fixj");
        JsonNode negative = problem(call(json(put("/api/v1/settings/step-weights"),
                Map.of("weights", Map.of("create", 1.0, "balr", -1, "fixb", 0.3, "jmr", 0.25, "fixj", 0.2)))), 422, "invalid");
        assertThat(negative.toString()).contains("weights.balr");
        problem(call(get("/api/v1/settings/step-weights").param("anken", "NOPE-1")), 404, "not_found");
    }

    @Test
    void estimationReadWriteAndImport() throws Exception {
        Map<String, Object> row = new java.util.HashMap<>(Map.of("id", 0, "function_name", "Run", "effort_h", 16, "task_key", "PAY-1102"));
        JsonNode saved = call(json(put("/api/v1/planning/PAY-1100/estimation"), Map.of("rows", List.of(row)))).json();
        assertThat(saved.get("phases").get(0).get("phase").asText()).isEqualTo("Implement_Coding"); // the Task's
        assertThat(saved.get("rows").get(0).get("subphase").asText()).isEqualTo("Payment flow revision");
        assertThat(saved.get("phases").get(0).get("total_effort_h").asDouble()).isEqualTo(16.0);
        assertThat(call(get("/api/v1/planning/PAY-1100/estimation")).json().get("rows")).hasSize(1);
        problem(call(json(put("/api/v1/planning/PAY-1100/estimation"), Map.of("rows", List.of(row))).with(as("an.nguyen@acme.vn"))),
                403, "forbidden");
        JsonNode imported = call(multipart("/api/v1/planning/PAY-1100/estimation/import").file(new org.springframework.mock.web.MockMultipartFile(
                "file", "e.csv", "text/csv", "Task,Function,Steps,Effort (h)\nPAY-1102,Login,5,8\nPAY-9999,,4,8\n"
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8)))).json();
        assertThat(imported.get(0).get("errors")).isEmpty();
        assertThat(imported.get(0).get("task").asText()).isEqualTo("PAY-1102");
        assertThat(imported.get(1).get("errors")).hasSize(3);
        assertThat(call(get("/api/v1/planning/estimation/template")).text()).contains("Task,Function,Steps,Effort (h)");
    }

    @Test
    void detailPlanTemplateImportsBackUnchangedAndAppliesWhatChanged() throws Exception {
        Map<String, Object> row = new java.util.HashMap<>(Map.of("id", 0, "function_name", "Run", "effort_h", 16, "task_key", "PAY-1102"));
        long id = call(json(put("/api/v1/planning/PAY-1100/estimation"), Map.of("rows", List.of(row)))).json().get("rows").get(0).get("id").asLong();
        call(json(put("/api/v1/planning/PAY-1100/detail"), Map.of("order", List.of(id),
                "assigns", List.of(Map.of("row_id", id, "ba_id", "an")))));
        call(json(post("/api/v1/planning/PAY-1100/detail/auto-allocate"), Map.of("phase", "Implement_Coding", "start", "2026-10-12")));
        problem(call(json(post("/api/v1/planning/PAY-1100/detail/auto-allocate"), Map.of("phase", "Implement_Coding", "start", "12/10"))),
                400, "invalid");
        Res t = call(get("/api/v1/planning/PAY-1100/detail/template"));
        assertThat(t.contentType()).isEqualTo(DetailPlanFiles.XLSX);
        List<List<String>> rows = LeaveFiles.readRows("t.xlsx", t.bytes());
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).subList(0, 6)).containsExactly(String.valueOf(id), "Implement_Coding", "Run", "Ticket", rows.get(0).get(4), "An");
        List<String> header = LeaveFiles.readAllRows("t.xlsx", t.bytes()).get(0);
        assertThat(header.subList(0, 9)).isEqualTo(DetailPlanImportService.COLUMNS);
        assertThat(header.get(9)).matches("\\d{4}-\\d{2}-\\d{2}"); // the first day of the window
        JsonNode same = call(multipart("/api/v1/planning/PAY-1100/detail/import/preview")
                .file(new MockMultipartFile("file", "t.xlsx", DetailPlanFiles.XLSX, t.bytes()))).json();
        assertThat(same.get(0).get("errors")).isEmpty();
        assertThat(same.get(0).get("changes")).isEmpty();
        JsonNode v = call(json(post("/api/v1/planning/PAY-1100/detail/import"), Map.of("lines",
                List.of(Map.of("ref", String.valueOf(id), "cells", Map.of(header.get(9), 3, header.get(10), 5)))))).json();
        assertThat(v.get("lines").get(0).get("cells").toString()).contains(header.get(9), header.get(10));
        problem(call(json(post("/api/v1/planning/PAY-1100/detail/import"), Map.of("lines", List.of(Map.of("ref", "999"))))), 422, "invalid");
        problem(call(json(post("/api/v1/planning/PAY-1100/detail/import"), Map.of("lines", List.of()))
                .with(as("an.nguyen@acme.vn"))), 403, "forbidden");
    }

    @Test
    void masterSchedulePicksMembersPerPhase() throws Exception {
        Map<String, Object> row = new java.util.HashMap<>(Map.of("id", 0, "function_name", "Run", "effort_h", 16, "task_key", "PAY-1102"));
        call(json(put("/api/v1/planning/PAY-1100/estimation"), Map.of("rows", List.of(row))));
        JsonNode v = call(json(put("/api/v1/planning/PAY-1100/master-schedule/phases/Implement_Coding/members"),
                Map.of("member_ids", List.of("an")))).json();
        JsonNode ita = null;
        for (JsonNode p : v.get("phases")) {
            if (p.get("phase").asText().equals("Implement_Coding")) {
                ita = p;
            }
        }
        assertThat(ita).isNotNull();
        assertThat(ita.get("member_ids").get(0).asText()).isEqualTo("an");
        assertThat(ita.has("ba_effort_h")).isTrue();
        problem(call(json(put("/api/v1/planning/PAY-1100/master-schedule/phases/Implement_Coding/members"), Map.of("member_ids", List.of("an")))
                .with(as("an.nguyen@acme.vn"))), 403, "forbidden");
    }

    @Test
    void saveVersionNeedsAReason() throws Exception {
        problem(call(json(post("/api/v1/planning/PAY-1100/detail/versions"), Map.of("reason", " "))), 422, "invalid");
        problem(call(json(post("/api/v1/planning/PAY-1100/detail/versions"), Map.of())), 400, "invalid");
    }

    @Test
    void onboardingIsForAdmins() throws Exception {
        problem(call(get("/api/v1/onboarding").with(as("an.nguyen@acme.vn"))), 403, "forbidden");
        problem(call(get("/api/v1/onboarding/lookup").param("key", "PAY-1500").with(as("an.nguyen@acme.vn"))), 403, "forbidden");
        assertThat(call(get("/api/v1/onboarding/lookup").param("key", "PAY-1500")).json().get("tracked").asBoolean()).isFalse();
        JsonNode v = call(json(post("/api/v1/onboarding"), Map.of("key", "PAY-1500"))).json();
        assertThat(v.get("step").asInt()).isEqualTo(2);
        assertThat(call(get("/api/v1/onboarding")).json().get(0).get("epic_key").asText()).isEqualTo("PAY-1500");
        assertThat(call(json(put("/api/v1/onboarding/PAY-1500"), Map.of("step", 3, "anken_prefix", "RFD"))).json().get("anken_prefix").asText())
                .isEqualTo("RFD");
        assertThat(call(get("/api/v1/onboarding/PAY-1500/tasks")).json().get("tasks").size()).isEqualTo(2);
        problem(call(json(put("/api/v1/onboarding/PAY-1500"), Map.of("step", 9))), 422, "invalid");
        assertThat(call(delete("/api/v1/onboarding/PAY-1500")).status()).isEqualTo(204);
        problem(call(get("/api/v1/onboarding/PAY-1500")), 404, "not_found");
    }

    @Test
    void ganttPreviewKeepsValidMovesAndPushStaysInScope() throws Exception {
        var valid = Map.of("key", "PAY-1262", "start", "2026-10-12", "member_id", "binh");
        var gone = Map.of("key", "PAY-9", "start", "2026-10-12", "member_id", "binh");
        JsonNode preview = call(json(post("/api/v1/planning/preview?anken=PAY-1100"),
                Map.of("start", "2026-10-05", "changes", List.of(gone, valid), "allow_unavailable", true))).json();
        assertThat(preview.at("/changes/0/key").asText()).isEqualTo("PAY-1262");
        assertThat(preview.at("/unavailable/0/key").asText()).isEqualTo("PAY-9");
        problem(call(json(post("/api/v1/planning/push?anken=PAY-1300"), Map.of("changes", List.of(valid)))), 404, "not_found");
    }

    @Test
    void detailPushNeedsTheReviewedRevision() throws Exception {
        String path = "/api/v1/planning/PAY-1100";
        var row = Map.of("id", 0, "function_name", "Run", "effort_h", 8, "task_key", "PAY-1102");
        long id = call(json(put(path + "/estimation"), Map.of("rows", List.of(row)))).json().at("/rows/0/id").asLong();
        String plan = path + "/detail";
        call(json(put(plan), Map.of("order", List.of(id), "assigns", List.of(Map.of("row_id", id, "ba_id", "an")))));
        String push = plan + "/push";
        var force = Map.of("force", true);
        String rev = call(json(post(push + "/preview"), force)).json().path("revision").asText();
        assertThat(rev).isNotBlank();
        assertThat(call(json(post(push + "/preview"), force)).json().path("revision").asText()).isEqualTo(rev);
        call(json(put(plan + "/cells"), Map.of("cells", List.of(Map.of("ref", String.valueOf(id), "day", "2026-10-12", "hours", 8)))));
        problem(call(json(post(push), Map.of("force", true, "revision", rev))), 409, "conflict");
        assertThat(call(get(plan)).json().at("/rows/0/pushed_at").isNull()).isTrue();
        JsonNode review = call(json(post(push + "/preview"), force)).json();
        JsonNode create = review.at("/creates/0");
        assertThat(create.path("assignee_id").asText()).isEqualTo("an");
        assertThat(create.path("estimate_h").asDouble()).isEqualTo(8);
        assertThat(create.path("planned_start").asText()).isEqualTo("2026-10-12");
        assertThat(create.path("planned_end").asText()).isEqualTo("2026-10-12");
        String fresh = review.path("revision").asText();
        assertThat(call(json(post(push), Map.of("force", true, "revision", fresh))).json().path("created").size()).isEqualTo(1);
    }

    @Test
    void onePicPatchLeavesTheOtherSlotsAlone() throws Exception {
        String path = "/api/v1/planning/PAY-1100";
        long id = call(json(put(path + "/estimation"), Map.of("rows", List.of(Map.of("id", 0, "function_name", "Login",
                "steps", 5, "effort_h", 8, "task_key", "PAY-1102"))))).json().at("/rows/0/id").asLong();
        call(json(patch(path + "/detail/pic"), Map.of("row_id", id, "slot", "ba", "member_id", "an")));
        var plan = call(json(patch(path + "/detail/pic"), Map.of("row_id", id, "slot", "bal", "member_id", "minh"))).json();
        assertThat(plan.at("/rows/0/ba_id").asText()).isEqualTo("an");
        assertThat(plan.at("/rows/0/bal_id").asText()).isEqualTo("minh");
        assertThat(plan.at("/lines/0/task_key").asText()).isEqualTo("PAY-1102");
    }

    @Test
    void detailPlanDraftRoundTrip() throws Exception {
        Map<String, Object> row = new java.util.HashMap<>(Map.of("id", 0, "function_name", "Run", "effort_h", 16, "task_key", "PAY-1102"));
        JsonNode est = call(json(put("/api/v1/planning/PAY-1100/estimation"), Map.of("rows", List.of(row)))).json();
        long id = est.get("rows").get(0).get("id").asLong();
        assertThat(est.get("rows").get(0).get("task_key").asText()).isEqualTo("PAY-1102");
        assertThat(est.get("tasks").toString()).contains("PAY-1102");
        row.put("task_key", "PAY-9999");
        problem(call(json(put("/api/v1/planning/PAY-1100/estimation"), Map.of("rows", List.of(row)))), 422, "invalid");
        JsonNode v = call(json(put("/api/v1/planning/PAY-1100/detail"), Map.of("order", List.of(id),
                "assigns", List.of(Map.of("row_id", id, "ba_id", "an"))))).json();
        assertThat(v.get("rows").get(0).get("ba_id").asText()).isEqualTo("an");
        assertThat(v.get("rows").get(0).get("task_key").asText()).isEqualTo("PAY-1102");
        assertThat(v.get("problems").toString()).isEqualTo("[]"); // no master schedule yet: not a problem for the push
        problem(call(json(put("/api/v1/planning/PAY-1100/detail"), Map.of("order", List.of(), "assigns", List.of()))
                .with(as("an.nguyen@acme.vn"))), 403, "forbidden");
        problem(call(json(put("/api/v1/planning/PAY-1100/detail/cells"), Map.of("cells", List.of())).with(as("an.nguyen@acme.vn"))), 403, "forbidden");
        problem(call(json(put("/api/v1/planning/PAY-1100/detail/jira/PAY-1"), Map.of("total_h", 1)).with(as("an.nguyen@acme.vn"))), 403, "forbidden");
        problem(call(post("/api/v1/planning/PAY-1100/detail/push/preview")), 422, "invalid"); // Run's 16h not planned yet
        problem(call(post("/api/v1/planning/PAY-1100/detail/push").with(as("an.nguyen@acme.vn"))), 403, "forbidden");
    }

    @Test
    void createFunction() throws Exception {
        Res r = call(json(post("/api/v1/anken/PAY-1100/functions"), Map.of("parent_key", "PAY-1102", "name", "Installment",
                "ba", "an", "bal", "minh", "jm", "tanaka", "create_hours", 8)));
        assertThat(r.status()).isEqualTo(201);
        assertThat(r.json().get("keys").get(0).asText()).isEqualTo("PAY-1501");
    }

    @Test
    void leavesCrudImportExport() throws Exception {
        Res r = call(json(post("/api/v1/leaves"), Map.of("member_id", "an", "type", "full", "date_from", "2026-11-02",
                "date_to", "2026-11-06", "note", "")));
        assertThat(r.status()).isEqualTo(201);
        assertThat(r.text()).isEqualTo("{\"days\":5}");
        problem(call(json(post("/api/v1/leaves"), Map.of("member_id", "an", "type", "full", "date_from", "2026-11-06",
                "date_to", "2026-11-02"))), 422, "invalid");
        MockMultipartFile csv = new MockMultipartFile("file", "x.csv", "text/csv",
                "﻿Member,From,To,Type,Note\nChi,2026-12-01,2026-12-02,Half day,\n".getBytes(StandardCharsets.UTF_8));
        JsonNode pv = call(multipart("/api/v1/leaves/import/preview").file(csv)).json();
        assertThat(pv.get("file").asText()).isEqualTo("x.csv");
        assertThat(pv.get("rows").get(0).get("error").asText()).isEmpty();
        assertThat(pv.get("working_days").asInt()).isEqualTo(2);
        JsonNode sample = call(post("/api/v1/leaves/import/preview").param("sample", "true")).json();
        assertThat(sample.get("file").asText()).isEqualTo("leave-november.xlsx");
        assertThat(sample.get("rows")).hasSize(10);
        JsonNode res = call(json(post("/api/v1/leaves/import"), Map.of("rows", List.of(List.of("Chi", "2026-12-01", "2026-12-02",
                "Half day", ""))))).json();
        assertThat(res.toString()).isEqualTo("{\"imported\":2,\"month\":\"2026-12\"}");
        Res x = call(get("/api/v1/leaves/export").param("month", "2026-12"));
        assertThat(x.contentType()).startsWith("application/vnd.ms-excel");
        assertThat(x.text()).contains("Lê Minh Chi");
        assertThat(call(get("/api/v1/leaves/template")).text()).startsWith("﻿Member");
        problem(call(multipart("/api/v1/leaves/import/preview").file(new MockMultipartFile("file", "x.pdf", "application/pdf",
                "%PDF".getBytes()))), 422, "invalid");
        assertThat(call(delete("/api/v1/leaves/1")).status()).isEqualTo(204);
        problem(call(delete("/api/v1/leaves/1")), 404, "not_found");
    }

    @Test
    void dailyCaptureNoteAndCaptureTime() throws Exception {
        Res r = call(post("/api/v1/daily/snapshots").param("anken", "PAY-1100"));
        assertThat(r.json().get("snapshots").get(0).get("date").asText()).isEqualTo("2026-10-07");
        assertThat(call(get("/api/v1/daily").param("anken", "PAY-1100").param("date", "2026-10-07")).json().get("live").asBoolean()).isTrue();
        problem(call(get("/api/v1/daily").param("anken", "PAY-1100").param("date", "2026-10-01")), 404, "not_found");
        assertThat(call(json(put("/api/v1/daily/notes/PAY-1172"), Map.of("note", " Ask on Friday "))).text())
                .isEqualTo("{\"key\":\"PAY-1172\",\"note\":\"Ask on Friday\"}");
        assertThat(call(json(put("/api/v1/settings/daily-capture"), Map.of("time", "17:30"))).text()).isEqualTo("{\"time\":\"17:30\"}");
        problem(call(json(put("/api/v1/settings/daily-capture"), Map.of("time", "25:00"))), 400, "invalid");
        assertThat(call(get("/api/v1/daily").param("anken", "PAY-1100")).json().get("auto_capture").asText()).isEqualTo("17:30");
        // a BA reads the Daily Overview but does not capture or write notes
        String ba = "an.nguyen@acme.vn";
        assertThat(call(get("/api/v1/daily").param("anken", "PAY-1100").with(as(ba))).status()).isEqualTo(200);
        problem(call(post("/api/v1/daily/snapshots").param("anken", "PAY-1100").with(as(ba))), 403, "forbidden");
        problem(call(json(put("/api/v1/daily/notes/PAY-1172"), Map.of("note", "x")).with(as(ba))), 403, "forbidden");
    }

    @Test
    void settingsWrites() throws Exception {
        assertThat(call(json(post("/api/v1/settings/jira/test"), Map.of("url", "https://acme-pay.atlassian.net", "email", "a@b")))
                .text()).isEqualTo("{\"status\":\"ok\"}");
        problem(call(json(post("/api/v1/settings/epics"), Map.of("key", "PAY-1100"))), 409, "conflict");
        JsonNode epics = call(json(post("/api/v1/settings/epics"), Map.of("key", "PAY-1500"))).json().get("epics");
        assertThat(epics.findValuesAsText("key")).contains("PAY-1500");
        problem(call(json(post("/api/v1/extra-days"), Map.of("date", "2026-10-07", "note", ""))), 422, "invalid");
        assertThat(call(json(put("/api/v1/settings/alerts"), Map.of("soon_days", 3, "effort_warn_pct", 80, "held_days", 3,
                "review_rounds", 3, "capacity_pct", 100))).json().get("soon_days").asDouble()).isEqualTo(3);
        JsonNode pv = call(json(post("/api/v1/settings/name-rules/preview"), Map.of("rule", "[{function}] {step}", "sample", "[X] Create"))).json();
        assertThat(pv.get("sample_matches").asBoolean()).isTrue();
        assertThat(pv.get("step").asText()).isEqualTo("create");
        JsonNode tp = call(json(post("/api/v1/settings/name-rules/task-preview"), Map.of("rule", "[{anken_prefix}] {sub_phase}", "sample", "[PAY] Prepare"))).json();
        assertThat(tp.get("sample_matches").asBoolean()).isTrue();
        assertThat(tp.get("values").get("sub_phase").asText()).isEqualTo("Prepare");
    }

    @Test
    void structureEndpoints() throws Exception {
        assertThat(call(get("/api/v1/settings/structure")).json().get("phases").toString())
                .isEqualTo("[\"Prepare\",\"Implement_Coding\",\"Function Unit Test\"]");
        Map<String, Object> body = Map.of("phases", List.of("UC"),
                "tasks", List.of(Map.of("match", "[Implement_Coding] *", "phase", "UC", "prefix", "UCI")));
        JsonNode pv = call(json(post("/api/v1/settings/structure/preview"), body)).json();
        assertThat(pv.get("seen").findValues("key").stream().map(JsonNode::asText).toList()).contains("PAY-1102");
        for (JsonNode t : pv.get("seen")) {
            if (t.get("key").asText().equals("PAY-1102")) {
                assertThat(t.get("template").asInt()).isZero();
            }
        }
        problem(call(json(put("/api/v1/settings/structure"), Map.of("phases", List.of("UC"),
                "tasks", List.of(Map.of("match", "X", "phase", "QA"))))), 422, "invalid");
        JsonNode saved = call(json(put("/api/v1/settings/structure"), body)).json();
        assertThat(saved.get("tasks").get(0).get("prefix").asText()).isEqualTo("UCI");
        assertThat(saved.get("tasks").get(0).get("workflow").asBoolean()).isTrue();
    }

    @Test
    void structureImportReadsCsvAndExcelByTheTaskNameRule() throws Exception {
        JsonNode rows = call(multipart("/api/v1/settings/structure/import?anken=PAY-1100").file(new org.springframework.mock.web.MockMultipartFile(
                "file", "phases.csv", "text/csv", "﻿Phase;Task name;Prefix;Type;Workflow\nITA;ITA Prepare;ITAP;Task;5 steps\n;;;;\nUC;Q&A;;Epic;None\n"
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8)))).json();
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).get("match").asText()).isEqualTo("[*] ITA Prepare"); // the demo's Task pattern "[{anken_prefix}] {sub_phase}"
        assertThat(rows.get(0).get("workflow").asBoolean()).isTrue();
        assertThat(rows.get(0).get("errors")).isEmpty();
        assertThat(rows.get(1).get("line").asInt()).isEqualTo(3);
        assertThat(rows.get(1).get("errors")).isEmpty(); // an unknown Type is Task
        assertThat(rows.get(1).get("type").asText()).isEmpty();
        java.io.ByteArrayOutputStream xlsx = new java.io.ByteArrayOutputStream();
        try (org.apache.poi.xssf.usermodel.XSSFWorkbook wb = new org.apache.poi.xssf.usermodel.XSSFWorkbook()) {
            org.apache.poi.ss.usermodel.Sheet ws = wb.createSheet();
            List<List<String>> cells = List.of(List.of("Phase", "Task name", "Prefix", "Type", "Workflow"), List.of("UC", "Q&A", "QA", "QnA", "None"));
            for (int i = 0; i < cells.size(); i++) {
                org.apache.poi.ss.usermodel.Row r = ws.createRow(i);
                for (int c = 0; c < cells.get(i).size(); c++) {
                    r.createCell(c).setCellValue(cells.get(i).get(c));
                }
            }
            wb.write(xlsx);
        }
        JsonNode fromExcel = call(multipart("/api/v1/settings/structure/import").file(new org.springframework.mock.web.MockMultipartFile(
                "file", "phases.xlsx", "application/octet-stream", xlsx.toByteArray()))).json();
        assertThat(fromExcel).hasSize(1);
        assertThat(fromExcel.get(0).get("match").asText()).isEqualTo("[*] Q&A");
        assertThat(fromExcel.get(0).get("type").asText()).isEqualTo("qna");
        assertThat(fromExcel.get(0).get("workflow").asBoolean()).isFalse();
        problem(call(multipart("/api/v1/settings/structure/import").file(new org.springframework.mock.web.MockMultipartFile(
                "file", "phases.txt", "text/plain", new byte[0]))), 422, "invalid");
        problem(call(multipart("/api/v1/settings/structure/import").file(new org.springframework.mock.web.MockMultipartFile(
                "file", "phases.csv", "text/csv", "Phase\n".getBytes(java.nio.charset.StandardCharsets.UTF_8))).with(as("an.nguyen@acme.vn"))),
                403, "forbidden");
    }

    @Test
    void savingAnAnkensRulesLeavesOthersAlone() throws Exception {
        String before1300 = call(get("/api/v1/settings/name-rules?anken=PAY-1300")).text();
        String beforeDefault = call(get("/api/v1/settings/name-rules")).text();
        call(json(put("/api/v1/settings/name-rules?anken=PAY-1100"), Map.of("rule", "[{sub_phase_prefix}] {function} - {step}", "aliases", Map.of("create", "Make"))));
        JsonNode own = call(get("/api/v1/settings/name-rules?anken=PAY-1100")).json();
        assertThat(own.get("rule").asText()).isEqualTo("[{sub_phase_prefix}] {function} - {step}");
        assertThat(own.get("aliases").get("create").asText()).isEqualTo("Make");
        assertThat(call(get("/api/v1/settings/name-rules?anken=PAY-1300")).text()).isEqualTo(before1300);
        assertThat(call(get("/api/v1/settings/name-rules")).text()).isEqualTo(beforeDefault);
    }

    @Test
    void invalidStructureForAnAnkenSavesNothing() throws Exception {
        String structure = call(get("/api/v1/settings/structure?anken=PAY-1100")).json().get("phases").toString();
        String started = call(get("/api/v1/sync/runs/latest")).json().get("started_at").asText();
        problem(call(json(put("/api/v1/settings/structure?anken=PAY-1100"), Map.of("phases", List.of("UC"),
                "tasks", List.of(Map.of("match", "X", "phase", "QA"))))), 422, "invalid");
        assertThat(call(get("/api/v1/settings/structure?anken=PAY-1100")).json().get("phases").toString()).isEqualTo(structure);
        assertThat(call(get("/api/v1/sync/runs/latest")).json().get("started_at").asText()).isEqualTo(started);
    }

    @Test
    void copyRejectsSelfAndUnknown() throws Exception {
        problem(call(json(post("/api/v1/settings/anken/PAY-1100/copy"), Map.of("from", "PAY-1100"))), 422, "invalid");
        problem(call(json(post("/api/v1/settings/anken/PAY-1100/copy"), Map.of("from", "NOPE-1"))), 404, "not_found");
        problem(call(json(post("/api/v1/settings/anken/NOPE-1/copy"), Map.of("from", "default"))), 404, "not_found");
    }

    @Test
    void copyFromAnotherAnken() throws Exception {
        call(json(put("/api/v1/settings/name-rules?anken=PAY-1100"), Map.of("rule", "[{sub_phase_prefix}] {function} - {step}", "aliases", Map.of("create", "Make"))));
        JsonNode view = call(json(post("/api/v1/settings/anken/PAY-1300/copy"), Map.of("from", "PAY-1100"))).json();
        assertThat(view.get("name_rules").get("rule").asText()).isEqualTo("[{sub_phase_prefix}] {function} - {step}");
        assertThat(view.get("structure").get("phases").toString()).isEqualTo(
                call(get("/api/v1/settings/structure?anken=PAY-1100")).json().get("phases").toString());
        JsonNode copied = call(get("/api/v1/settings/name-rules?anken=PAY-1300")).json();
        assertThat(copied.get("rule").asText()).isEqualTo("[{sub_phase_prefix}] {function} - {step}");
        assertThat(copied.get("aliases").get("create").asText()).isEqualTo("Make");
        call(json(post("/api/v1/settings/anken/PAY-1300/copy"), Map.of("from", "default")));
        assertThat(call(get("/api/v1/settings/name-rules?anken=PAY-1300")).json().get("aliases").get("create").asText()).isEqualTo("Create");
    }

    @Test
    void syncEndpoint() throws Exception {
        assertThat(call(json(post("/api/v1/sync"), Map.of("full", false))).json().get("status").asText()).isEqualTo("ok");
    }
}
