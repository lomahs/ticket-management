package tracker.adapters.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Stream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.DemoTest;
import tracker.adapters.fake.Dataset;
import tracker.adapters.web.auth.AuthApi;
import tracker.application.ports.AccessRepository;
import tracker.application.ports.AnkenMemberRepository;
import tracker.application.ports.AnkenRepository;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.MemberRepository;
import tracker.application.ports.TestingRepository;
import tracker.domain.AccessStatus;
import tracker.domain.Anken;
import tracker.domain.AnkenScopeSetting;
import tracker.domain.Feature;
import tracker.domain.Level;
import tracker.domain.Flags;
import tracker.domain.Function;
import tracker.domain.EventField;
import tracker.domain.Issue;
import tracker.domain.IssueEvent;
import tracker.domain.Member;
import tracker.domain.Permission;
import tracker.domain.Role;
import tracker.domain.StepKind;
import tracker.domain.Worklog;
import tracker.domain.testing.TestCase;

/** A viewer only ever receives the anken they may see; `an` is a member of PAY-1100 only, `zoe` of PAY-1300 only. */
@DemoTest
@AutoConfigureMockMvc
@DirtiesContext
class AnkenScopeApiTest extends ApiTestSupport {
    static final String AN = "an.nguyen@acme.vn";
    /** A sub-task of PAY-1300. */
    static final String PAY_1300_SUBTASK = "PAY-1342";
    /** Every demo member works on PAY-1100, so the test adds one who does not. */
    static final String OUTSIDER = "zoe";
    /** A PIM whose anken scope is limited to their membership (PAY-1100); see {@link #pimOfPay1100Only()}. */
    static final String PIM = "pia@acme.vn";
    static final String CURRENT_RUN = "/api/v1/testing/{epic}/runs/current";
    static final String GROUPS = "/api/v1/testing-groups";
    static final String GROUP = GROUPS + "/{id}";
    static final String DAILY_GROUPS = "/api/v1/daily/groups";
    static final String FILE_DETAIL = "/api/v1/testing/{epic}/files/{id}";
    /** A sub-task of PAY-1100. */
    static final String PAY_1100_SUBTASK = "PAY-1213";

    @Autowired
    AnkenMemberRepository ankenMembers;
    @Autowired
    AnkenRepository anken;
    @Autowired
    AccessRepository access;
    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    RequestMappingHandlerMapping mappings;
    @Autowired
    IssueRepository issues;
    @Autowired
    MemberRepository members;
    @Autowired
    TestingRepository testing;

    @BeforeEach
    void anInPay1100OnlyAndZoeInPay1300Only() {
        members.save(new Member(OUTSIDER, "Zoe", "Zoe Outsider", Role.BA, "VN", "#123456"));
        ankenMembers.add("PAY-1300", OUTSIDER, "test", Instant.now().toString());
        for (String epic : ankenMembers.findEpicsOf("an")) {
            if (!epic.equals("PAY-1100")) {
                ankenMembers.remove(epic, "an");
            }
        }
        ankenMembers.add("PAY-1100", "an", "test", Instant.now().toString());
    }

    private static List<String> keys(JsonNode cards) {
        List<String> out = new ArrayList<>();
        cards.forEach(c -> out.add(c.get("key").asText()));
        return out;
    }

    private static List<String> ids(JsonNode members) {
        return ids(members, "id");
    }

    private static List<String> ids(JsonNode rows, String field) {
        List<String> out = new ArrayList<>();
        rows.forEach(m -> out.add(m.get(field).asText()));
        return out;
    }

    @Test
    void baOverviewShowsOnlyTheirAnken() throws Exception {
        Res r = call(get("/api/v1/anken").with(as(AN)));
        assertThat(r.status()).as(r.text()).isEqualTo(200);
        assertThat(keys(r.json())).containsExactly("PAY-1100");
    }

    @Test
    void baCannotOpenAnotherAnken() throws Exception {
        problem(call(get("/api/v1/anken/PAY-1300").with(as(AN))), 404, "not_found");
        problem(call(get("/api/v1/anken/PAY-1300/matrix").with(as(AN))), 404, "not_found");
        assertThat(call(get("/api/v1/anken/PAY-1100").with(as(AN))).status()).isEqualTo(200);
        problem(call(get("/api/v1/anken").param("anken", "PAY-1300").with(as(AN))), 404, "not_found");
    }

    @Test
    void ticketOfAnotherAnkenIs404() throws Exception {
        JsonNode e = problem(call(get("/api/v1/tickets/" + PAY_1300_SUBTASK).with(as(AN))), 404, "not_found");
        assertThat(e.get("detail").asText()).isEqualTo("Ticket " + PAY_1300_SUBTASK + " was not found");
        problem(call(get("/api/v1/tickets/" + PAY_1300_SUBTASK + "/function").with(as(AN))), 404, "not_found");
        assertThat(call(get("/api/v1/tickets/" + PAY_1300_SUBTASK)).status()).isEqualTo(200); // the admin sees it
    }

    @Test
    void membersAreScoped() throws Exception {
        Set<String> allowed = new HashSet<>(ankenMembers.findAll().get("PAY-1100"));
        List<Issue> pay1100 = issues.findByEpics(List.of("PAY-1100"));
        for (Issue i : pay1100) {
            allowed.add(i.assigneeId());
            i.worklogs().stream().map(Worklog::memberId).forEach(allowed::add);
            i.events().stream().filter(e -> e.field() == EventField.ASSIGNEE).forEach(e -> {
                allowed.add(e.fromValue());
                allowed.add(e.toValue());
            });
        }
        for (Function f : Flags.buildFunctions(pay1100)) {
            allowed.add(f.ownerId());
            allowed.add(f.cells().get(0) != null ? f.cells().get(0).reporterId() : null); // a BAL is a reporter or a BAL Review assignee
        }
        List<String> mine = ids(call(get("/api/v1/members").with(as(AN))).json());
        assertThat(mine).contains("an").doesNotContain(OUTSIDER).isSorted().allMatch(allowed::contains);
        assertThat(ids(call(get("/api/v1/members")).json())).contains(OUTSIDER); // the admin sees every anken
    }

    @Test
    void myWorkOfAMemberOutsideTheScopeIs404() throws Exception {
        JsonNode e = problem(call(get("/api/v1/my-work").param("member", OUTSIDER).with(as(AN))), 404, "not_found");
        assertThat(e.get("detail").asText()).isEqualTo("Member " + OUTSIDER + " was not found");
        assertThat(call(get("/api/v1/my-work").param("member", "an").with(as(AN))).status()).isEqualTo(200);
        assertThat(call(get("/api/v1/my-work").param("member", OUTSIDER)).status()).isEqualTo(200); // the admin sees PAY-1300
    }

    /** The epics of every task card on a My Work page. */
    private static Set<String> epicsOf(JsonNode myWork) {
        List<JsonNode> cards = new ArrayList<>();
        for (String list : List.of("delay", "due_today", "due_next", "related")) {
            myWork.get(list).forEach(cards::add);
        }
        myWork.get("backlog").forEach(g -> g.get("items").forEach(cards::add));
        Set<String> out = new HashSet<>();
        cards.forEach(c -> out.add(c.get("epic_key").asText()));
        return out;
    }

    @Test
    void myOwnWorkOpensWithoutAMembershipAndShowsOnlyTheScope() throws Exception {
        Res all = call(get("/api/v1/my-work").param("member", "an")); // the admin sees an's work on every anken
        assertThat(epicsOf(all.json())).contains("PAY-1100", "PAY-1300");
        assertThat(epicsOf(call(get("/api/v1/my-work").param("member", "an").with(as(AN))).json())).containsExactly("PAY-1100");

        ankenMembers.remove("PAY-1100", "an"); // an is now a member of no anken
        Res own = call(get("/api/v1/my-work").param("member", "an").with(as(AN)));
        assertThat(own.status()).as(own.text()).isEqualTo(200);
        assertThat(epicsOf(own.json())).isEmpty();
        problem(call(get("/api/v1/my-work").param("member", "binh").with(as(AN))), 404, "not_found");
    }

    /** View as on My Work is for PM, PIM and admins; anyone else reads only their own page, and another's is "not found". */
    @Test
    void onlyPmPimAndAdminsReadAnothersMyWork() throws Exception {
        problem(call(get("/api/v1/my-work").param("member", "binh").with(as(AN))), 404, "not_found"); // a BA, binh is in PAY-1100 too
        assertThat(call(get("/api/v1/my-work").param("member", "an").with(as(AN))).status()).isEqualTo(200);
        pimOfPay1100Only();
        assertThat(call(get("/api/v1/my-work").param("member", "binh").with(as(PIM))).status()).isEqualTo(200);
        assertThat(call(get("/api/v1/my-work").param("member", "binh")).status()).isEqualTo(200); // the admin
    }

    @Test
    void earlierAssigneesOfAHandoverAreNamed() throws Exception {
        members.save(new Member("yuki", "Yuki", "Yuki Former", Role.BA, "JP", "#654321")); // in no anken, on no other issue
        Issue review = issues.findByEpics(List.of("PAY-1100")).stream().filter(i -> i.step() == StepKind.JM_REVIEW).findFirst()
                .orElseThrow();
        List<IssueEvent> events = new ArrayList<>(review.events());
        events.add(new IssueEvent("2026-09-01", EventField.ASSIGNEE, "yuki", review.assigneeId()));
        issues.save(new Issue(review.key(), review.project(), review.epicKey(), review.parentKey(), review.kind(), review.summary(),
                review.phase(), review.status(), review.assigneeId(), review.plannedStart(), review.plannedEnd(), review.estimateH(),
                review.remainingH(), review.created(), review.jiraStatus(), review.functionId(), review.functionName(), review.step(),
                review.worklogs(), events, review.reporterId()));

        assertThat(call(get("/api/v1/tickets/" + review.key()).with(as(AN))).json().get("history").toString())
                .contains("\"from_id\":\"yuki\"");
        JsonNode named = call(get("/api/v1/members").with(as(AN))).json();
        assertThat(ids(named)).contains("yuki");
        // Only the people of the scope may be picked (assigned, planned, given leave); yuki is only named.
        assertThat(entry(named, "yuki").get("people").asBoolean()).isFalse();
        assertThat(entry(named, "an").get("people").asBoolean()).isTrue();
    }

    private static JsonNode entry(JsonNode list, String id) {
        for (JsonNode n : list) {
            if (n.get("id").asText().equals(id)) {
                return n;
            }
        }
        throw new AssertionError("no " + id);
    }

    @Test
    void adminSeesAll() throws Exception {
        assertThat(keys(call(get("/api/v1/anken")).json())).hasSize(6);
    }

    @Test
    void ankenParamNarrows() throws Exception {
        assertThat(keys(call(get("/api/v1/anken").param("anken", "PAY-1300")).json())).containsExactly("PAY-1300");
    }

    /** A PIM sees every anken by default; with the scope setting "members" only the anken they are a member of. */
    private void pimOfPay1100Only() {
        members.save(new Member("pia", "Pia", "Pia Planner", Role.PIM, "VN", "#abcdef", PIM, Permission.USER, false, "acc-pia"));
        access.saveStatus("pia", AccessStatus.ACTIVE);
        access.saveAnkenScope("pia", AnkenScopeSetting.MEMBERS);
        ankenMembers.add("PAY-1100", "pia", "test", Instant.now().toString());
    }

    private String titleOf(String epic) {
        return anken.findAll().stream().filter(a -> a.key().equals(epic)).map(Anken::title).findFirst().orElseThrow();
    }

    /**
     * Every scoped GET under /api/v1 (auth, admin and settings aside): its pattern, the probes of PAY-1300 that `an` sends, and
     * the same request without them.
     */
    static Stream<Arguments> scopedGets() {
        String other = "anken=PAY-1300";
        return Stream.of(
                Arguments.of("/api/v1/anken", List.of("/api/v1/anken?" + other), "/api/v1/anken"),
                Arguments.of("/api/v1/anken/{epic}", List.of("/api/v1/anken/PAY-1300"), "/api/v1/anken/PAY-1100"),
                Arguments.of(CURRENT_RUN, List.of("/api/v1/testing/PAY-1300/runs/current"), "/api/v1/testing/PAY-1100/runs/current"),
                Arguments.of("/api/v1/testing/{epic}/config", List.of("/api/v1/testing/PAY-1300/config"), "/api/v1/testing/PAY-1100/config"),
                Arguments.of(GROUPS + "/settings-preview", List.of(), GROUPS + "/settings-preview?epics=PAY-1100&epics=PAY-1300"),
                Arguments.of("/api/v1/testing/{epic}/source", List.of("/api/v1/testing/PAY-1300/source"), "/api/v1/testing/PAY-1100/source"),
                Arguments.of("/api/v1/testing/{epic}/functions", List.of("/api/v1/testing/PAY-1300/functions"), "/api/v1/testing/PAY-1100/functions"),
                Arguments.of("/api/v1/testing/{epic}/summary", List.of("/api/v1/testing/PAY-1300/summary"), "/api/v1/testing/PAY-1100/summary"),
                Arguments.of(FILE_DETAIL, List.of("/api/v1/testing/PAY-1300/files/{id}"), "/api/v1/testing/PAY-1100/files/{id}"),
                Arguments.of("/api/v1/testing/{epic}/daily", List.of("/api/v1/testing/PAY-1300/daily"), "/api/v1/testing/PAY-1100/daily"),
                Arguments.of("/api/v1/testing/{epic}/burndown", List.of("/api/v1/testing/PAY-1300/burndown"), "/api/v1/testing/PAY-1100/burndown"),
                Arguments.of("/api/v1/testing/{epic}/cases", List.of("/api/v1/testing/PAY-1300/cases"), "/api/v1/testing/PAY-1100/cases"),
                Arguments.of("/api/v1/testing/{epic}/tasks", List.of("/api/v1/testing/PAY-1300/tasks"), "/api/v1/testing/PAY-1100/tasks"),
                Arguments.of(GROUPS, List.of(), GROUPS),
                Arguments.of(GROUP + "/summary", List.of(GROUP + "/summary?metadata=true"), GROUP + "/summary"),
                Arguments.of(GROUP + "/daily", List.of(), GROUP + "/daily"),
                Arguments.of(GROUP + "/burndown", List.of(GROUP + "/burndown?epic=PAY-1300"), GROUP + "/burndown"),
                Arguments.of(GROUP + "/cases", List.of(GROUP + "/cases?epic=PAY-1300"), GROUP + "/cases"),
                Arguments.of("/api/v1/testing/config", List.of("/api/v1/testing/config"), "/api/v1/testing/config"),
                Arguments.of("/api/v1/anken/{epic}/matrix", List.of("/api/v1/anken/PAY-1300/matrix"), "/api/v1/anken/PAY-1100/matrix"),
                Arguments.of("/api/v1/daily", List.of("/api/v1/daily?" + other), "/api/v1/daily?anken=PAY-1100"),
                Arguments.of(DAILY_GROUPS, List.of(), DAILY_GROUPS),
                Arguments.of(DAILY_GROUPS + "/{id}", List.of(), DAILY_GROUPS + "/{id}"),
                Arguments.of("/api/v1/ticket-check", List.of("/api/v1/ticket-check?" + other), "/api/v1/ticket-check"),
                Arguments.of("/api/v1/anken/{epic}/tickets", List.of("/api/v1/anken/PAY-1300/tickets?label=overdue"),
                        "/api/v1/anken/PAY-1100/tickets?label=overdue"),
                Arguments.of("/api/v1/my-work", List.of("/api/v1/my-work?member=an&" + other, "/api/v1/my-work?member=" + OUTSIDER),
                        "/api/v1/my-work?member=an"),
                Arguments.of("/api/v1/members", List.of("/api/v1/members?" + other), "/api/v1/members"),
                Arguments.of("/api/v1/meta", List.of("/api/v1/meta"), "/api/v1/meta"),
                Arguments.of("/api/v1/sync/runs/latest", List.of("/api/v1/sync/runs/latest"), "/api/v1/sync/runs/latest"),
                Arguments.of("/api/v1/tickets/{key}", List.of("/api/v1/tickets/" + PAY_1300_SUBTASK), "/api/v1/tickets/" + PAY_1100_SUBTASK),
                Arguments.of("/api/v1/tickets/board", List.of("/api/v1/tickets/board?anken=PAY-1300"), "/api/v1/tickets/board?anken=PAY-1100"),
                Arguments.of("/api/v1/tickets/subtask-types", List.of("/api/v1/tickets/subtask-types?anken=PAY-1300"),
                        "/api/v1/tickets/subtask-types?anken=PAY-1100"),
                Arguments.of("/api/v1/tickets/{key}/function", List.of("/api/v1/tickets/" + PAY_1300_SUBTASK + "/function"),
                        "/api/v1/tickets/" + PAY_1100_SUBTASK + "/function"),
                Arguments.of("/api/v1/planning", List.of("/api/v1/planning?start=2026-10-05&" + other), "/api/v1/planning?start=2026-10-05"),
                Arguments.of("/api/v1/planning/{epic}/estimation", List.of("/api/v1/planning/PAY-1300/estimation"),
                        "/api/v1/planning/PAY-1100/estimation"),
                Arguments.of("/api/v1/planning/estimation/template", List.of("/api/v1/planning/estimation/template"),
                        "/api/v1/planning/estimation/template"),
                Arguments.of("/api/v1/planning/{epic}/master-schedule", List.of("/api/v1/planning/PAY-1300/master-schedule"),
                        "/api/v1/planning/PAY-1100/master-schedule"),
                Arguments.of("/api/v1/planning/{epic}/detail", List.of("/api/v1/planning/PAY-1300/detail"), "/api/v1/planning/PAY-1100/detail"),
                Arguments.of("/api/v1/planning/{epic}/detail/auto-settings", List.of("/api/v1/planning/PAY-1300/detail/auto-settings"),
                        "/api/v1/planning/PAY-1100/detail/auto-settings"),
                Arguments.of("/api/v1/planning/{epic}/detail/template", List.of("/api/v1/planning/PAY-1300/detail/template"),
                        "/api/v1/planning/PAY-1100/detail/template"),
                Arguments.of("/api/v1/effort/timesheet", List.of("/api/v1/effort/timesheet?from=2026-10-05&to=2026-10-11&" + other),
                        "/api/v1/effort/timesheet?from=2026-10-05&to=2026-10-11"),
                Arguments.of("/api/v1/effort/timesheet/{member}/{date}",
                        List.of("/api/v1/effort/timesheet/" + OUTSIDER + "/2026-10-06", "/api/v1/effort/timesheet/binh/2026-10-06?" + other),
                        "/api/v1/effort/timesheet/binh/2026-10-06"),
                Arguments.of("/api/v1/effort/analysis", List.of("/api/v1/effort/analysis?" + other), "/api/v1/effort/analysis"),
                Arguments.of("/api/v1/effort/burndown", List.of("/api/v1/effort/burndown?" + other, "/api/v1/effort/burndown?member=" + OUTSIDER),
                        "/api/v1/effort/burndown"),
                Arguments.of("/api/v1/effort/burndown/day", List.of("/api/v1/effort/burndown/day?date=2026-10-07&" + other,
                                "/api/v1/effort/burndown/day?date=2026-10-07&member=" + OUTSIDER),
                        "/api/v1/effort/burndown/day?date=2026-10-07"),
                Arguments.of("/api/v1/calendar", List.of("/api/v1/calendar?month=2026-10&" + other), "/api/v1/calendar?month=2026-10"),
                Arguments.of("/api/v1/leaves/export", List.of("/api/v1/leaves/export?month=2026-10&" + other),
                        "/api/v1/leaves/export?month=2026-10"),
                Arguments.of("/api/v1/leaves/template", List.of("/api/v1/leaves/template"), "/api/v1/leaves/template"));
    }

    /** A dated case reaches Daily and Detail. A linked function without a plan also appears on the burndown. */
    private String seedReportGroup() throws Exception {
        var existing = call(get(GROUPS)).json();
        if (!existing.isEmpty()) return existing.at("/0/id").asText();
        var epics = List.of("PAY-1100", "PAY-1300");
        for (String epic : epics) {
            var test = new TestCase("Login", "Phone", 3, "1", "FPT", "OK", "2026-10-05", epic, "", "");
            long file = testing.upload(epic, epic + ".xlsx", 1, List.of(test), "test", Instant.now().toString());
            testing.setTask(file, "Prepare", epic + "-task", "Execute");
            testing.link(file, epic + "-function");
        }
        var created = call(json(post(GROUPS), Map.of("name", "Scope release", "epics", epics)));
        assertThat(created.status()).as(created.text()).isEqualTo(201);
        return created.json().get("id").asText();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("scopedGets")
    void noEndpointLeaksAnotherAnken(String pattern, List<String> probes, String plain) throws Exception {
        if (pattern.equals(GROUPS + "/settings-preview")) {
            problem(call(get(plain).with(as(AN))), 403, "forbidden");
            return;
        }
        String viewer = AN;
        if (pattern.equals(CURRENT_RUN)) {
            // Run details require write access. Seed the visible run so the positive probe exercises a 200 with a body.
            pimOfPay1100Only();
            viewer = PIM;
            assertThat(call(post("/api/v1/testing/PAY-1100/runs/load").with(as(viewer))).status()).isEqualTo(202);
        } else if (pattern.startsWith(DAILY_GROUPS)) {
            String id = seedReportGroup();
            plain = plain.replace("{id}", id);
            assertThat(call(get(plain)).text()).contains("PAY-1100", "PAY-1300");
        } else if (pattern.startsWith(GROUPS)) {
            String id = seedReportGroup();
            probes = probes.stream().map(url -> url.replace("{id}", id)).toList();
            plain = plain.replace("{id}", id);
            assertThat(call(get(plain)).text()).as("admin sees both members on " + plain).contains("PAY-1100", "PAY-1300");
        } else if (pattern.equals(FILE_DETAIL)) {
            // Both uploads exist, so a missing file cannot mask a missing anken check.
            String at = Instant.now().toString();
            long hidden = testing.upload("PAY-1300", "Hidden.xlsx", 0, List.of(), "test", at);
            long visible = testing.upload("PAY-1100", "Visible.xlsx", 0, List.of(), "test", at);
            probes = probes.stream().map(url -> url.replace("{id}", Long.toString(hidden))).toList();
            plain = plain.replace("{id}", Long.toString(visible));
        }
        for (String url : probes) {
            Res r = call(get(url).with(as(viewer)));
            if (pattern.startsWith(GROUPS) && url.contains("?epic=")) {
                assertThat(problem(r, 404, "not_found").at("/errors/0/field").asText()).isEqualTo("group");
                assertThat(r.text()).doesNotContain("PAY-1300");
            } else if (pattern.equals(CURRENT_RUN) || pattern.equals(FILE_DETAIL)) {
                assertThat(r.status()).as(url).isEqualTo(404);
            } else if (pattern.startsWith(GROUPS)) {
                assertThat(r.status()).as(url).isEqualTo(200);
                assertThat(r.text()).contains("PAY-1100");
            }
            if (r.status() != 404) {
                assertThat(r.status()).as(url + " " + r.text()).isEqualTo(200);
                assertThat(r.text()).as(url).doesNotContain("PAY-13").doesNotContain("\"" + OUTSIDER + "\"").doesNotContain("Zoe Outsider");
            }
        }
        Res r = call(get(plain).with(as(viewer)));
        assertThat(r.status()).as(plain + " " + r.text()).isEqualTo(200);
        if (pattern.equals(DAILY_GROUPS + "/{id}")) {
            var single = call(get("/api/v1/daily?anken=PAY-1100").with(as(viewer))).json().get("content");
            for (String field : List.of("groups", "burndowns", "typed", "pct", "diff_h", "actual_remain_h", "plan_remain_h")) {
                assertThat(r.json().get(field)).as(field).isEqualTo(single.get(field));
            }
        } else if (pattern.equals(GROUPS)) {
            assertThat(r.json().findValuesAsText("key")).isNotEmpty().containsOnly("PAY-1100");
        } else if (pattern.startsWith(GROUP + "/")) {
            String single = "/api/v1/testing/PAY-1100" + pattern.substring(GROUP.length());
            assertThat(r.json()).as(plain).isEqualTo(call(get(single).with(as(viewer))).json());
        }
        for (String epic : Dataset.TRACKED_EPICS) {
            if (!epic.equals("PAY-1100")) {
                assertThat(r.text()).as(plain).doesNotContain(epic);
            }
        }
        assertThat(r.text()).as(plain).doesNotContain("\"" + OUTSIDER + "\"").doesNotContain("Zoe Outsider");
    }

    @Test
    @DirtiesContext
    void dailyGroupsRequireOnlyOverviewAndRejectUnavailableGroups() throws Exception {
        String id = seedReportGroup();
        String hidden = call(json(post(GROUPS), Map.of("name", "Hidden release", "epics", List.of("PAY-1420", "CRM-400"))))
                .json().get("id").asText();
        access.saveOverride("an", Feature.TESTING, Level.NONE);
        assertThat(call(get(GROUPS).with(as(AN))).status()).isEqualTo(403);
        Res list = call(get(DAILY_GROUPS).with(as(AN)));
        assertThat(list.status()).isEqualTo(200);
        assertThat(list.text()).contains("Scope release").doesNotContain("Hidden release", "PAY-1300", "PAY-1420", "CRM-400");
        assertThat(call(get(DAILY_GROUPS + "/" + id).with(as(AN))).status()).isEqualTo(200);
        for (String missing : List.of(hidden, "999999")) {
            var error = problem(call(get(DAILY_GROUPS + "/" + missing).with(as(AN))), 404, "not_found");
            assertThat(error.get("detail").asText()).isEqualTo("Report group unavailable");
            assertThat(error.at("/errors/0/field").asText()).isEqualTo("group");
        }
    }

    @Test
    void theLeakTestCoversEveryScopedGet() {
        Set<String> listed = new TreeSet<>();
        scopedGets().forEach(a -> listed.add((String) a.get()[0]));
        Set<String> found = new TreeSet<>();
        for (Map.Entry<RequestMappingInfo, HandlerMethod> e : mappings.getHandlerMethods().entrySet()) {
            Class<?> api = e.getValue().getBeanType();
            if (api == AuthApi.class || api == AdminApi.class || api == SettingsApi.class
                    || api == AnkenMembersApi.class // needs the members feature: see ApiAnkenMembersTest
                    || api == AllocationApi.class // needs the members feature: see ApiAllocationTest
                    || api == OnboardingApi.class // admins only: see ApiWritesTest.onboardingIsForAdmins
                    || api == DevicesApi.class // the Devices area is team-wide; its anken options: ApiDevicesTest
                    || !e.getKey().getMethodsCondition().getMethods().contains(RequestMethod.GET)) {
                continue;
            }
            e.getKey().getPatternValues().stream().filter(p -> p.startsWith("/api/v1/")).forEach(found::add);
        }
        assertThat(listed).isEqualTo(found);
    }

    @Test
    void timesheetRowsArePeopleOfTheScope() throws Exception {
        JsonNode rows = call(get("/api/v1/effort/timesheet").param("from", "2026-10-05").param("to", "2026-10-11").with(as(AN)))
                .json().get("rows");
        List<String> ids = new ArrayList<>();
        rows.forEach(r -> ids.add(r.get("member_id").asText()));
        TreeSet<String> people = new TreeSet<>(ankenMembers.findAll().get("PAY-1100"));
        people.remove("tanaka"); // JM has no row
        assertThat(ids).isEqualTo(List.copyOf(people));
        List<String> all = new ArrayList<>();
        call(get("/api/v1/effort/timesheet").param("from", "2026-10-05").param("to", "2026-10-11")).json().get("rows")
                .forEach(r -> all.add(r.get("member_id").asText()));
        assertThat(all).contains(OUTSIDER); // the admin sees PAY-1300's people too
    }

    @Test
    void dayDetailListsOnlyWorklogsOnIssuesInScope() throws Exception {
        Issue elsewhere = issues.findAll().stream().filter(i -> !i.epicKey().equals("PAY-1100") && !i.worklogs().isEmpty())
                .filter(i -> ankenMembers.exists("PAY-1100", i.worklogs().get(0).memberId())).findFirst().orElseThrow();
        Worklog w = elsewhere.worklogs().get(0);
        String url = "/api/v1/effort/timesheet/" + w.memberId() + "/" + w.date();
        assertThat(call(get(url)).json().get("entries").toString()).contains(elsewhere.key()); // the admin sees every anken
        Res mine = call(get(url).with(as(AN)));
        assertThat(mine.status()).as(mine.text()).isEqualTo(200);
        assertThat(mine.json().get("entries").toString()).doesNotContain(elsewhere.key());
    }

    @Test
    void cannotAssignANonMember() throws Exception {
        JsonNode e = problem(call(json(post("/api/v1/tickets/" + PAY_1100_SUBTASK + "/changes/preview"), Map.of("assignee_id", OUTSIDER))), 422,
                "invalid");
        assertThat(e.get("errors").get(0).get("field").asText()).isEqualTo("assignee_id");
        assertThat(e.get("detail").asText()).isEqualTo("Zoe is not a member of " + titleOf("PAY-1100"));
    }

    @Test
    void ganttPreviewReportsEachInvalidMoveAndStillPreviewsValidOnes() throws Exception {
        String day = "2026-10-12";
        Issue sample = issues.findByKey(PAY_1100_SUBTASK).orElseThrow();
        issues.save(new Issue("PAY-9090", sample.project(), sample.epicKey(), sample.parentKey(), sample.kind(), "Undated",
                sample.phase(), sample.status(), "an", null, null, 3, 3, day, sample.jiraStatus(), null, "Undated", null, List.of(), List.of()));
        var missingDates = Map.of("key", "PAY-9090", "start", day, "member_id", "an");
        var outsider = Map.of("key", "PAY-1262", "start", day, "member_id", OUTSIDER);
        var unknown = Map.of("key", "PAY-1211", "start", day, "member_id", "unknown");
        var valid = Map.of("key", PAY_1100_SUBTASK, "start", day, "member_id", "an");
        var preview = call(json(post("/api/v1/planning/preview?anken=PAY-1100"), Map.of("start", day,
                "allow_unavailable", true, "changes", List.of(missingDates, outsider, unknown, valid)))).json();
        assertThat(preview.at("/changes/0/key").asText()).isEqualTo(PAY_1100_SUBTASK);
        assertThat(preview.path("unavailable").findValuesAsText("key")).containsExactly("PAY-9090", "PAY-1262", "PAY-1211");
        assertThat(preview.at("/unavailable/0/reason").asText()).contains("no plan");
        assertThat(preview.at("/unavailable/1/reason").asText()).contains("not a member");
        assertThat(preview.at("/unavailable/2/reason").asText()).contains("Unknown member");
        for (var invalid : List.of(missingDates, outsider, unknown)) {
            problem(call(json(post("/api/v1/planning/push?anken=PAY-1100"), Map.of("changes", List.of(valid, invalid)))), 422, "invalid");
        }
    }

    @Test
    void planningAndNewFunctionsNeedMembersOfTheAnken() throws Exception {
        JsonNode e = problem(call(json(post("/api/v1/planning/preview"), Map.of("start", "2026-10-05",
                "changes", List.of(Map.of("key", "PAY-1262", "start", "2026-10-11", "member_id", OUTSIDER))))), 422, "invalid");
        assertThat(e.get("errors").get(0).get("field").asText()).isEqualTo("changes.0.member_id");
        assertThat(e.get("detail").asText()).isEqualTo("Zoe is not a member of " + titleOf("PAY-1100"));
        e = problem(call(json(post("/api/v1/anken/PAY-1100/functions/preview"), Map.of("parent_key", "PAY-1102", "name", "Installment",
                "ba", "an", "bal", "minh", "jm", OUTSIDER, "create_hours", 8))), 422, "invalid");
        assertThat(e.get("errors").get(0).get("field").asText()).isEqualTo("jm");
        assertThat(e.get("detail").asText()).isEqualTo("Zoe is not a member of " + titleOf("PAY-1100"));
    }

    @Test
    void writesToAHiddenTicketAre404() throws Exception {
        pimOfPay1100Only();
        // ticket edits write to Jira, which only admins do (and admins see every anken)
        problem(call(json(post("/api/v1/tickets/" + PAY_1300_SUBTASK + "/changes/preview"), Map.of("status", "R")).with(as(PIM))), 403,
                "forbidden");
        problem(call(json(post("/api/v1/planning/preview"), Map.of("start", "2026-10-05",
                "changes", List.of(Map.of("key", PAY_1300_SUBTASK, "start", "2026-10-11", "member_id", "chi")))).with(as(PIM))),
                404, "not_found");
        problem(call(json(post("/api/v1/anken/PAY-1300/functions/preview"), Map.of("parent_key", "PAY-1301", "name", "X",
                "ba", "an", "bal", "minh", "jm", "tanaka", "create_hours", 8)).with(as(PIM))), 404, "not_found");
    }

    @Test
    void pmCannotPushAPlanForAHiddenAnken() throws Exception {
        pimOfPay1100Only();
        JsonNode e = problem(call(json(post("/api/v1/planning/push"),
                Map.of("changes", List.of(Map.of("key", PAY_1300_SUBTASK, "start", "2026-10-12", "member_id", "chi")))).with(as(PIM))),
                404, "not_found");
        assertThat(e.get("detail").asText()).isEqualTo("Ticket " + PAY_1300_SUBTASK + " was not found");
    }

    @Test
    void leaveOfAMemberOutsideScopeIs404() throws Exception {
        pimOfPay1100Only();
        JsonNode e = problem(call(json(post("/api/v1/leaves"), Map.of("member_id", OUTSIDER, "type", "full", "date_from", "2026-11-02",
                "date_to", "2026-11-02", "note", "")).with(as(PIM))), 404, "not_found");
        assertThat(e.get("detail").asText()).isEqualTo("Member " + OUTSIDER + " was not found");
        assertThat(call(json(post("/api/v1/leaves"), Map.of("member_id", "an", "type", "full", "date_from", "2026-11-02",
                "date_to", "2026-11-02", "note", "")).with(as(PIM))).status()).isEqualTo(201);
        Res admin = call(json(post("/api/v1/leaves"), Map.of("member_id", OUTSIDER, "type", "full", "date_from", "2026-11-03",
                "date_to", "2026-11-03", "note", "")));
        assertThat(admin.status()).as(admin.text()).isEqualTo(201);
        int zoes = call(get("/api/v1/calendar").param("month", "2026-11")).json().get("rows").findValues("leave").stream()
                .filter(l -> !l.isNull() && l.get("member_id").asText().equals(OUTSIDER)).findFirst().orElseThrow().get("id").asInt();
        // Zoe's leave is not found, like a missing one: the answer does not say whose it is.
        JsonNode edit = problem(call(json(put("/api/v1/leaves/" + zoes),
                Map.of("member_id", "an", "type", "full", "date_from", "2026-11-04", "date_to", "2026-11-04", "note", "")).with(as(PIM))),
                404, "not_found");
        assertThat(edit.get("detail").asText()).isEqualTo("Leave " + zoes + " was not found");
        JsonNode del = problem(call(delete("/api/v1/leaves/" + zoes).with(as(PIM))), 404, "not_found");
        assertThat(del.get("detail").asText()).isEqualTo("Leave " + zoes + " was not found");
        assertThat(del.toString()).doesNotContain(OUTSIDER);
        JsonNode missing = problem(call(delete("/api/v1/leaves/999999").with(as(PIM))), 404, "not_found");
        assertThat(missing.get("detail").asText()).isEqualTo("Leave 999999 was not found");
    }

    @Test
    void ownLeaveNeedsNoMembership() throws Exception {
        ankenMembers.remove("PAY-1100", "an"); // an is now a member of no anken
        Res own = call(json(post("/api/v1/leaves"), Map.of("member_id", "an", "type", "full", "date_from", "2026-11-09",
                "date_to", "2026-11-09", "note", "")).with(as(AN)));
        assertThat(own.status()).as(own.text()).isEqualTo(201);
        JsonNode rows = call(get("/api/v1/calendar").param("month", "2026-11").with(as(AN))).json().get("rows");
        assertThat(ids(rows, "member_id")).containsExactly("an"); // their own row, nobody else's
        int leaveId = rows.get(0).findValues("leave").stream().filter(l -> !l.isNull()).findFirst().orElseThrow().get("id").asInt();
        assertThat(call(delete("/api/v1/leaves/" + leaveId).with(as(AN))).status()).isEqualTo(204);
        JsonNode e = problem(call(json(post("/api/v1/leaves"), Map.of("member_id", OUTSIDER, "type", "full", "date_from", "2026-11-09",
                "date_to", "2026-11-09", "note", "")).with(as(AN))), 404, "not_found");
        assertThat(e.get("detail").asText()).isEqualTo("Member " + OUTSIDER + " was not found");
    }

    @Test
    void importAndExportCoverOnlyPeopleOfTheScope() throws Exception {
        pimOfPay1100Only();
        call(json(post("/api/v1/leaves"), Map.of("member_id", OUTSIDER, "type", "full", "date_from", "2026-10-26",
                "date_to", "2026-10-26", "note", ""))); // as the admin
        assertThat(call(get("/api/v1/leaves/export").param("month", "2026-10")).text()).contains("Zoe Outsider");
        assertThat(call(get("/api/v1/leaves/export").param("month", "2026-10").with(as(PIM))).text()).doesNotContain("Zoe Outsider");
        JsonNode rows = call(json(post("/api/v1/leaves/import"), Map.of("rows", List.of(
                List.of("Zoe", "2026-12-01", "2026-12-01", "All day", ""), List.of("Chi", "2026-12-01", "2026-12-01", "All day", ""))))
                .with(as(PIM))).json();
        assertThat(rows.get("imported").asInt()).isEqualTo(1);
    }
}
