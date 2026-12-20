package tracker.config;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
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
import tracker.application.devices.BorrowingRepository;
import tracker.application.devices.DeviceCatalogRepository;
import tracker.application.devices.DeviceRepository;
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
import tracker.domain.StepKind;
import tracker.domain.TicketField;
import tracker.domain.TaskTemplate;
import tracker.domain.WorkStructure;
import tracker.domain.devices.Borrowing;
import tracker.domain.devices.BorrowingStatus;
import tracker.domain.devices.Device;
import tracker.domain.devices.DeviceSource;
import tracker.domain.devices.ProjectRef;
import tracker.domain.devices.TypeKind;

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
     * The demo test case files Testing loads for PAY-1100: shipped name → path in the folder. The samples of
     * {@code test-management} are each the file of an ITA Execute function; the variant, without TOOL_DATA, shows how Create
     * TOOL_DATA reads a device row far above the header; on those under {@code Create fails/} Create TOOL_DATA fails, each for its
     * own reason (Android, which no device family word matches, is an invalid device name).
     */
    static final Map<String, String> DEMO_TEST_FILES = new java.util.LinkedHashMap<>();
    /** The ITA Execute functions the samples test, in the order of {@link #DEMO_TEST_FILES}. */
    static final List<String> DEMO_FUNCTIONS = List.of("Payment gateway timeout handling", "Payment result notification", "Partial refund");
    static {
        DEMO_TEST_FILES.put("TC_Sample_01.xlsx", "ITA/ITA-Execute_Payment gateway timeout handling.xlsx");
        DEMO_TEST_FILES.put("TC_Sample_02.xlsx", "ITA/ITA-Execute_Payment result notification.xlsx");
        DEMO_TEST_FILES.put("TC_Sample_04.xlsx", "ITA/ITA-Execute_Partial refund.xlsx");
        DEMO_TEST_FILES.put("TC_Variant_FarDevice.xlsx", "Variants/Device row far above the header.xlsx");
        DEMO_TEST_FILES.put("TC_Variant_NoDevice.xlsx", "Create fails/No device name.xlsx");
        DEMO_TEST_FILES.put("TC_Fail_InvalidDevice.xlsx", "Create fails/Device name is invalid.xlsx");
        DEMO_TEST_FILES.put("TC_Fail_OldLabels.xlsx", "Create fails/Header labels not in Config.xlsx");
        DEMO_TEST_FILES.put("TC_Fail_MissingColumn.xlsx", "Create fails/Missing result column.xlsx");
        DEMO_TEST_FILES.put("TC_Fail_SameDeviceTwice.xlsx", "Create fails/Same device twice.xlsx");
        DEMO_TEST_FILES.put("TC_Fail_OneBrokenSheet.xlsx", "Create fails/One sheet of two broken.xlsx");
    }
    /** The days the demo plans the Create step of each ITA Execute function, 4 h each: around the samples' Test Dates. */
    static final List<String> DEMO_EXECUTE_DAYS = List.of("2026-09-03", "2026-09-04", "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10");

    /**
     * Gives PAY-1100 a folder of test case files: the samples are copied next to the database ({@code <database file>-testing/
     * PAY-1100}), so Create TOOL_DATA and Clear results write a copy, never the files shipped. Runs once, like the seed, and
     * again when the folder saved for PAY-1100 is gone (a temporary folder, or one removed by hand).
     */
    @Bean
    @Order(Ordered.LOWEST_PRECEDENCE)
    public ApplicationRunner demoTestCases(TestingRepository testing, SeedRepository seeds, DataSourceProperties db, Clock clock,
                                           SettingsStore store, TicketService tickets, EstimationService estimation,
                                           EstimationRepository estimationRows, PlanCellRepository cells, IssueRepository issues,
                                           FakeJira jira, SyncService sync,
                                           @Value("${tracker.demo.test-phase:true}") boolean testPhase) {
        return args -> {
            if (testPhase && !seeds.done("demo_testing_phase")) {
                demoTestPhase(store, tickets, estimation, estimationRows, cells);
                seeds.markDone("demo_testing_phase", Instant.now(clock).toString());
            }
            if (testPhase && !seeds.done("demo_testing_execute_worklogs")) {
                if (seeds.done("demo_testing_execute_steps")) {
                    backfillExecuteWorklogs(issues, jira, sync);
                } else if (seedExecuteSteps(issues, tickets, estimationRows, clock, jira)) {
                    seeds.markDone("demo_testing_execute_steps", Instant.now(clock).toString());
                }
                if (seeds.done("demo_testing_execute_steps")) {
                    seeds.markDone("demo_testing_execute_worklogs", Instant.now(clock).toString());
                }
            }
            String saved = testing.folder("PAY-1100");
            if (seeds.done("demo_testing_folder") && saved != null && Files.isDirectory(Path.of(saved))) {
                return;
            }
            String url = db.determineUrl();
            Path base = url == null || !url.startsWith("jdbc:sqlite:") || url.contains(":memory:")
                    ? Files.createTempDirectory("tracker-demo-testing")
                    : Path.of(url.substring("jdbc:sqlite:".length()).split("\\?", 2)[0] + "-testing");
            Path folder = base.resolve("PAY-1100").toAbsolutePath().normalize();
            Files.createDirectories(folder);
            for (Map.Entry<String, String> f : DEMO_TEST_FILES.entrySet()) {
                try (InputStream in = DemoConfig.class.getResourceAsStream("/demo/testing/" + f.getKey())) {
                    if (in != null) {
                        Path to = folder.resolve(f.getValue());
                        Files.createDirectories(to.getParent());
                        Files.copy(in, to, StandardCopyOption.REPLACE_EXISTING);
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
        for (String fn : DEMO_FUNCTIONS) {
            rows.add(new EstimationRow(0, epic, pos++, "", "", fn, 3, 16, null, null, null, created.get("create"), null));
        }
        for (String fn : DEMO_FUNCTIONS) {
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

    /** Only the previous seed's closed, untouched sample steps need historical time. */
    private static void backfillExecuteWorklogs(IssueRepository issues, FakeJira jira, SyncService sync) {
        var all = issues.findByEpics(List.of("PAY-1100"));
        var tasks = all.stream().filter(i -> i.kind() == IssueKind.PARENT && "[PAY] ITA Execute".equals(i.summary())).toList();
        if (tasks.size() != 1) return;
        var keys = all.stream().filter(i -> tasks.getFirst().key().equals(i.parentKey()) && i.step() == StepKind.CREATE
                && i.status() == Status.CLOSED && i.worklogs().isEmpty() && i.estimateH() == 24 && i.remainingH() == 24
                && "minh".equals(i.assigneeId()) && DEMO_EXECUTE_DAYS.getFirst().equals(i.plannedStart())
                && DEMO_EXECUTE_DAYS.getLast().equals(i.plannedEnd()) && DEMO_FUNCTIONS.contains(i.functionName())
                && i.summary().equals("[PAY] " + i.functionName() + " – Create")).map(Issue::key).toList();
        if (keys.isEmpty()) return;
        jira.seedWorklogs(keys, DEMO_EXECUTE_DAYS, 4);
        sync.refresh(keys);
    }

    /** Older demo databases already have the three estimation rows, but no Jira functions to link to. */
    private static boolean seedExecuteSteps(IssueRepository issues, TicketService tickets, EstimationRepository rows, Clock clock, FakeJira jira) {
        String epic = "PAY-1100";
        List<Issue> all = issues.findByEpics(List.of(epic));
        var tasks = all.stream().filter(i -> i.kind() == IssueKind.PARENT && "[PAY] ITA Execute".equals(i.summary())).toList();
        if (tasks.size() != 1) return false;
        String task = tasks.getFirst().key();
        List<NewTicket> missing = new java.util.ArrayList<>();
        for (String fn : DEMO_FUNCTIONS) {
            if (all.stream().anyMatch(i -> task.equals(i.parentKey()) && fn.equals(i.functionName())
                    && i.step() == StepKind.CREATE)) continue;
            missing.add(new NewTicket("step" + missing.size(), true, task, null, "[PAY] " + fn + " – Create",
                    "minh", null, DEMO_EXECUTE_DAYS.getFirst(), DEMO_EXECUTE_DAYS.getLast(), 24.0, List.of()));
        }
        if (!missing.isEmpty()) {
            Viewer admin = new Viewer("minh.hoang@acme.vn", "Minh", "minh", Role.BAL, true, AccessStatus.ACTIVE, Permissions.defaults(Role.BAL));
            var scope = new AnkenScope(Set.of(epic));
            var created = tickets.applyBatch(admin, scope, epic, List.of(), missing).created();
            jira.seedWorklogs(List.copyOf(created.values()), DEMO_EXECUTE_DAYS, 4);
            // The sample results and their plan are historical. Close only the steps we just created.
            var close = new TicketService.ExpectedChange(TicketField.STATUS, Status.NYS.value(), Status.CLOSED.value());
            var updates = created.values().stream().map(key -> new TicketService.ExpectedUpdate(key, List.of(close))).toList();
            tickets.applyBatch(admin, scope, epic, updates, List.of());
        }
        var pushed = rows.findByEpic(epic).stream()
                .filter(r -> !r.pushed() && task.equals(r.taskKey()) && DEMO_FUNCTIONS.contains(r.functionName()))
                .map(EstimationRow::id).toList();
        if (!pushed.isEmpty()) rows.markPushed(pushed, Instant.now(clock).toString());
        return true;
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
     * The Devices area: its lists, five devices (one expired) and four borrowings (waiting, accepted, handed over and Overdue,
     * returned). Demo data, so it goes straight to the repositories. Runs once, after the members are seeded.
     */
    @Bean
    @Order(Ordered.LOWEST_PRECEDENCE)
    public ApplicationRunner demoDevices(SeedRepository seeds, DeviceCatalogRepository catalog, DeviceRepository devices,
                                         BorrowingRepository borrowings, Clock clock, TransactionTemplate tx) {
        return args -> tx.executeWithoutResult(status -> {
            if (seeds.done("demo_devices")) {
                return;
            }
            String now = Instant.now(clock).toString();
            long iphone = catalog.saveType(null, "iPhone", TypeKind.IOS);
            long ipad = catalog.saveType(null, "iPad", TypeKind.IOS);
            long printer = catalog.saveType(null, "Printer", TypeKind.PRINTER);
            long android = catalog.saveType(null, "Android", TypeKind.OTHER);
            long a4 = catalog.savePaperSize(null, "A4");
            long a3 = catalog.savePaperSize(null, "A3");
            catalog.savePaperSize(null, "Letter");
            long bookUi = catalog.saveProject(null, "BookUI");
            long payment = catalog.saveProject(null, "Payment");
            LocalDate d = LocalDate.parse("2026-09-01");
            long ip1 = devices.save(new Device(0, "IP-001", "iPhone 15", iphone, "Apple", "18.1", "Black, 128 GB", DeviceSource.CUSTOMER, d,
                    LocalDate.parse("2026-12-31"), ProjectRef.anken("PAY-1100"), bookUi, "an", List.of(), false), "minh", now);
            long ip2 = devices.save(new Device(0, "IP-002", "iPhone 13 mini", iphone, "Apple", "17.6", "", DeviceSource.ADMIN,
                    LocalDate.parse("2026-08-15"), null, ProjectRef.own(bookUi), bookUi, null, List.of(), false), "minh", now);
            devices.save(new Device(0, "IPD-001", "iPad Air", ipad, "Apple", "18.0", "", DeviceSource.CUSTOMER, LocalDate.parse("2026-07-01"),
                    LocalDate.parse("2026-10-01"), ProjectRef.anken("PAY-1300"), payment, "binh", List.of(), false), "minh", now);
            long pr1 = devices.save(new Device(0, "PR-001", "LaserJet Pro", printer, "HP", null, "3rd floor", DeviceSource.ADMIN,
                    LocalDate.parse("2026-06-01"), null, ProjectRef.own(payment), payment, null, List.of(a3, a4), false), "minh", now);
            long an1 = devices.save(new Device(0, "AN-001", "Pixel 8", android, "Google", null, "", DeviceSource.CUSTOMER,
                    LocalDate.parse("2026-09-10"), null, ProjectRef.anken("PAY-1100"), bookUi, null, List.of(), false), "minh", now);
            LocalDateTime t = LocalDateTime.parse("2026-10-03T09:00");
            borrowings.save(new Borrowing(0, ip1, "binh", ProjectRef.anken("PAY-1300"), LocalDateTime.parse("2026-10-08T09:00"),
                    LocalDateTime.parse("2026-10-09T18:00"), BorrowingStatus.PENDING, "binh", now, null, null, null, null, "Payment app test"));
            borrowings.save(new Borrowing(0, ip2, "chi", ProjectRef.own(payment), LocalDateTime.parse("2026-10-10T09:00"),
                    LocalDateTime.parse("2026-10-12T18:00"), BorrowingStatus.ACCEPTED, "chi", now, "minh", now, null, null, ""));
            borrowings.save(new Borrowing(0, an1, "dung", ProjectRef.anken("PAY-1300"), t, LocalDateTime.parse("2026-10-06T18:00"),
                    BorrowingStatus.HANDED_OVER, "dung", now, "minh", now, t.plusMinutes(10), null, ""));
            borrowings.save(new Borrowing(0, pr1, "an", ProjectRef.own(bookUi), LocalDateTime.parse("2026-09-20T09:00"),
                    LocalDateTime.parse("2026-09-22T18:00"), BorrowingStatus.RETURNED, "an", now, "minh", now,
                    LocalDateTime.parse("2026-09-20T09:15"), LocalDateTime.parse("2026-09-22T17:30"), ""));
            seeds.markDone("demo_devices", now);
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
