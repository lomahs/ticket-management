package tracker.config;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.jdbc.DataSourceProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.transaction.support.TransactionTemplate;

import tracker.adapters.fake.Dataset;
import tracker.adapters.fake.FakeJira;
import tracker.adapters.web.auth.DemoLogins;
import tracker.application.SyncService;
import tracker.application.ports.AccessRepository;
import tracker.application.ports.AllocationRepository;
import tracker.application.ports.AnkenMemberRepository;
import tracker.application.ports.IssueRepository;
import tracker.application.ports.SeedRepository;
import tracker.application.ports.CalendarRepository;
import tracker.application.ports.JiraReaderFactory;
import tracker.application.ports.MemberRepository;
import tracker.application.ports.SecretBox;
import tracker.application.ports.SettingsRepository;
import tracker.application.ports.TestingRepository;
import tracker.application.ports.EstimationRepository;
import tracker.application.ports.PlanCellRepository;
import tracker.application.service.EstimationService;
import tracker.application.service.TicketService;
import tracker.application.service.TicketService.NewTicket;
import tracker.application.settings.SettingsStore;
import tracker.domain.AnkenScope;
import tracker.domain.EstimationRow;
import tracker.domain.Permissions;
import tracker.domain.Viewer;
import tracker.application.ports.TicketNoteRepository;
import tracker.application.service.SystemService.Mode;
import tracker.application.settings.TrackerSettings;
import tracker.domain.AccessStatus;
import tracker.domain.Allocation;
import tracker.domain.Issue;
import tracker.domain.IssueKind;
import tracker.domain.Member;
import tracker.domain.Role;
import tracker.domain.Status;
import tracker.domain.TaskTemplate;
import tracker.domain.WorkStructure;

/**
 * The {@code demo} profile: a simulated Jira site (writes enabled) and demo data. A new database is seeded with the team (an,
 * binh, chi, dung and minh can sign in), calendar and settings and given a full sync, before the server accepts requests; the
 * database is then kept between starts, and only {@code tracker.reset-database} ({@code DEMO_RESET=true}) starts it over. The
 * simulated Jira is kept next to the database ({@code tracker.db-jira.json}) and goes back to the demo data with a new database.
 * Sign-in goes through an embedded LDAP server (demo-users.ldif).
 */
@Configuration(proxyBeanMethods = false)
@Profile("demo")
public class DemoConfig {

    @Bean
    public Mode mode() {
        return new Mode("demo");
    }

    /**
     * The demo test case files Testing loads for PAY-1100, {@code test-management}'s samples: shipped name → the Execute
     * function of phase ITA each one tests.
     */
    static final Map<String, String> DEMO_TEST_FILES = new java.util.LinkedHashMap<>(Map.of(
            "TC_Sample_01.xlsx", "Payment gateway timeout handling",
            "TC_Sample_02.xlsx", "Payment result notification",
            "TC_Sample_04.xlsx", "Partial refund"));
    /** The days the demo plans the Create step of each ITA Execute function, 4 h each: around the samples' Test Dates. */
    static final List<String> DEMO_EXECUTE_DAYS = List.of("2026-09-03", "2026-09-04", "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10");

    /**
     * Gives PAY-1100 a folder of test case files: the samples are copied next to the database ({@code <database file>-testing/
     * PAY-1100}), so Create TOOL_DATA and Clear results write a copy, never the files shipped. Runs once, like the seed.
     */
    @Bean
    @Order(Ordered.LOWEST_PRECEDENCE)
    public ApplicationRunner demoTestCases(TestingRepository testing, SeedRepository seeds, DataSourceProperties db, Clock clock,
                                           SettingsStore store, TicketService tickets, EstimationService estimation,
                                           EstimationRepository estimationRows, PlanCellRepository cells,
                                           @Value("${tracker.demo.test-phase:true}") boolean testPhase) {
        return args -> {
            if (testPhase && !seeds.done("demo_testing_phase")) {
                demoTestPhase(store, tickets, estimation, estimationRows, cells);
                seeds.markDone("demo_testing_phase", Instant.now(clock).toString());
            }
            if (seeds.done("demo_testing_folder")) {
                return;
            }
            String url = db.determineUrl();
            Path base = url == null || !url.startsWith("jdbc:sqlite:") || url.contains(":memory:")
                    ? Files.createTempDirectory("tracker-demo-testing")
                    : Path.of(url.substring("jdbc:sqlite:".length()).split("\\?", 2)[0] + "-testing");
            Path folder = base.resolve("PAY-1100").toAbsolutePath().normalize();
            Files.createDirectories(folder);
            Files.createDirectories(folder.resolve("ITA"));
            for (Map.Entry<String, String> f : DEMO_TEST_FILES.entrySet()) {
                try (InputStream in = DemoConfig.class.getResourceAsStream("/demo/testing/" + f.getKey())) {
                    if (in != null) {
                        Files.copy(in, folder.resolve("ITA").resolve("ITA-Execute_" + f.getValue() + ".xlsx"), StandardCopyOption.REPLACE_EXISTING);
                    }
                }
            }
            testing.saveFolder("PAY-1100", folder.toString());
            seeds.markDone("demo_testing_folder", Instant.now(clock).toString());
        };
    }

    /**
     * Phase ITA on PAY-1100, as a test plan has it: Tasks ITA Create test case and ITA Execute in Jira, and on the Detail plan
     * the demo files' three functions under each, the Execute ones with their Create step planned on {@link #DEMO_EXECUTE_DAYS}.
     */
    static void demoTestPhase(SettingsStore store, TicketService tickets, EstimationService estimation, EstimationRepository estimationRows,
                              PlanCellRepository cells) {
        String epic = "PAY-1100";
        store.update(s -> {
            WorkStructure st = s.structureOf(epic);
            if (st.phases().contains("ITA")) return;
            s.anken.get(epic).structure = new WorkStructure(Stream.concat(st.phases().stream(), Stream.of("ITA")).toList(),
                    Stream.concat(st.tasks().stream(), Stream.of(new TaskTemplate("[*] ITA *", "ITA", "PAY"))).toList(), st.daily());
        });
        AnkenScope scope = new AnkenScope(Set.of(epic));
        Viewer admin = new Viewer("minh.hoang@acme.vn", "Minh", "minh", Role.BAL, true, AccessStatus.ACTIVE, Permissions.defaults(Role.BAL));
        Map<String, String> created = tickets.applyBatch(admin, scope, epic, List.of(), List.of(
                new NewTicket("create", false, null, null, "[PAY] ITA Create test case", "minh", null, null, null, null, List.of()),
                new NewTicket("execute", false, null, null, "[PAY] ITA Execute", "minh", null, null, null, null, List.of()))).created();
        List<EstimationRow> rows = new java.util.ArrayList<>();
        int pos = 0;
        for (String fn : DEMO_TEST_FILES.values()) {
            rows.add(new EstimationRow(0, epic, pos++, "", "", fn, 3, 16, null, null, null, created.get("create"), null));
        }
        for (String fn : DEMO_TEST_FILES.values()) {
            rows.add(new EstimationRow(0, epic, pos++, "", "", fn, 3, 24, null, null, null, created.get("execute"), null));
        }
        List<EstimationRow> kept = new java.util.ArrayList<>(estimationRows.findByEpic(epic));
        kept.addAll(rows);
        estimation.save(scope, epic, kept);
        List<PlanCellRepository.Cell> typed = new java.util.ArrayList<>();
        estimationRows.findByEpic(epic).stream().filter(r -> created.get("execute").equals(r.taskKey()))
                .forEach(r -> DEMO_EXECUTE_DAYS.forEach(d -> typed.add(new PlanCellRepository.Cell(r.id() + ":create", d, 4, false))));
        cells.saveRowCells(typed);
    }

    /** Kept in {@code <database file>-jira.json}, so each database has its own site; an in-memory database keeps it in memory. */
    @Bean
    public FakeJira fakeJira(Clock clock, DataSourceProperties db) {
        String url = db.determineUrl();
        if (url == null || !url.startsWith("jdbc:sqlite:") || url.contains(":memory:")) {
            return new FakeJira(clock);
        }
        return new FakeJira(clock, Path.of(url.substring("jdbc:sqlite:".length()).split("\\?", 2)[0] + "-jira.json"));
    }

    @Bean
    public JiraReaderFactory jiraReaderFactory(FakeJira jira) {
        return (url, email, token) -> jira;
    }

    /** The users of the embedded LDAP server (demo-users.ldif) for the login page; all have the password "demo". */
    @Bean
    public DemoLogins demoLogins() {
        return new DemoLogins(List.of("minh (admin)", "an", "binh", "chi", "dung", "lan (no access yet)"), "demo");
    }

    /** The demo members that can sign in; tanaka (JM) cannot, and lan (in the directory only) has to request access. */
    static final List<String> ACTIVE_MEMBERS = List.of("an", "binh", "chi", "dung", "minh");

    @Bean
    public SmartInitializingSingleton demoData(MemberRepository members, CalendarRepository calendar, SettingsRepository settings,
                                               AccessRepository access, SecretBox secrets, SyncService sync, TransactionTemplate tx,
                                               TicketNoteRepository notes, FakeJira jira) {
        return () -> {
            if (!members.findAll().isEmpty()) { // seeded on an earlier start: keep what was done since
                return;
            }
            jira.reset();
            tx.executeWithoutResult(status -> {
                Dataset.demoMembers().forEach(members::save);
                ACTIVE_MEMBERS.forEach(id -> access.saveStatus(id, AccessStatus.ACTIVE));
                Dataset.demoHolidays().values().forEach(calendar::saveHoliday);
                Dataset.demoLeaves().forEach(calendar::saveLeave);
                Dataset.EXTRA_DAYS.forEach(calendar::saveExtraDay);
                TrackerSettings s = new TrackerSettings();
                s.jira = new TrackerSettings.JiraConnection("https://acme-pay.atlassian.net", "tracker-bot@acme.vn",
                        secrets.encrypt("ATATT3xFfGF0-demo-token"), "15", Dataset.TRACKED_EPICS, "ok");
                s.statusMapping = new TrackerSettings.StatusMapping(Dataset.STATUS_BY_NAME);
                // The QnA and WorkRequest Tasks are typed for the Daily Overview: the Tasks a new anken starts with.
                s.structure = new WorkStructure(List.of("Prepare", "Implement_Coding", "Function Unit Test"), List.of(
                        new TaskTemplate("[*] QnA management", "Prepare", "", false, TaskTemplate.QNA),
                        new TaskTemplate("[*] Work requests", "Prepare", "", false, TaskTemplate.WORK_REQUEST)));
                s.nameRules.rule = Dataset.SUBTASK_RULE;
                s.nameRules.taskRule = Dataset.TASK_RULE;
                // the demo anken declare their other Tasks by "[Phase]"; the back-office one also its Operation Task (the team's meetings)
                for (String epic : Dataset.TRACKED_EPICS) {
                    List<String> phases = epic.equals("OPS-200") ? List.of("Prepare", "Implement_Coding", "Function Unit Test", "Operation")
                            : s.structure.phases();
                    TrackerSettings.AnkenSettings a = TrackerSettings.AnkenSettings.copyOf(s.structure, s.nameRules);
                    a.structure = new WorkStructure(phases, Stream.concat(s.structure.tasks().stream(),
                            phases.stream().map(p -> new TaskTemplate("[" + p + "] *", p, p))).toList());
                    s.anken.put(epic, a);
                }
                settings.save(s);
                Dataset.NOTES.forEach((key, note) -> notes.save(key, note, "minh", "2026-10-06T10:00:00+07:00"));
            });
            sync.run(true);
        };
    }

    /**
     * Every demo member works on PAY-1100, so the seeded memberships would not show any separation: after the seed, an
     * belongs to PAY-1100 and PAY-1300 only. Runs once, like the seed itself.
     */
    @Bean
    @Order(Ordered.LOWEST_PRECEDENCE)
    public ApplicationRunner demoAnkenScope(AnkenMemberRepository ankenMembers, SeedRepository seeds, Clock clock, TransactionTemplate tx,
                                            MemberRepository members, IssueRepository issues, AllocationRepository allocations) {
        return args -> tx.executeWithoutResult(status -> {
            String now = Instant.now(clock).toString();
            if (!seeds.done("demo_an_anken")) {
                List<String> keep = List.of("PAY-1100", "PAY-1300");
                ankenMembers.findEpicsOf("an").stream().filter(e -> !keep.contains(e)).forEach(e -> ankenMembers.remove(e, "an"));
                keep.forEach(e -> ankenMembers.add(e, "an", "seed", now));
                seeds.markDone("demo_an_anken", now);
            }
            if (!seeds.done("demo_allocations")) {
                seedAllocations(ankenMembers, members, issues, allocations, now);
                seeds.markDone("demo_allocations", now);
            }
        });
    }

    /**
     * From 2026-09-01: an gives 5h to PAY-1100 and 3h to PAY-1300; every other BA and BAL gives all 8h to the anken they are a
     * member of and have the most open sub-tasks on. Demo data, so it goes straight to the repository, not through the rules.
     */
    private static void seedAllocations(AnkenMemberRepository ankenMembers, MemberRepository members, IssueRepository issues,
                                        AllocationRepository allocations, String now) {
        String from = "2026-09-01";
        allocations.save(new Allocation("an", "PAY-1100", from, 5), "seed", now);
        allocations.save(new Allocation("an", "PAY-1300", from, 3), "seed", now);
        List<Issue> open = issues.findAll().stream()
                .filter(i -> i.kind() == IssueKind.SUBTASK && i.status() != Status.CLOSED && i.assigneeId() != null).toList();
        for (Member m : members.findAll()) {
            if (m.id().equals("an") || (m.role() != Role.BA && m.role() != Role.BAL)) {
                continue;
            }
            Set<String> mine = ankenMembers.findEpicsOf(m.id());
            open.stream().filter(i -> i.assigneeId().equals(m.id()) && mine.contains(i.epicKey()))
                    .collect(Collectors.groupingBy(Issue::epicKey, TreeMap::new, Collectors.counting()))
                    .entrySet().stream().max(Map.Entry.comparingByValue())
                    .ifPresent(e -> allocations.save(new Allocation(m.id(), e.getKey(), from, 8), "seed", now));
        }
    }
}
