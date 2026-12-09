package tracker.application.service;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import tracker.application.AppError.Invalid;
import tracker.application.TrackerContext;
import tracker.application.TrackerContextLoader;
import tracker.application.ports.EstimationRepository;
import tracker.application.ports.MasterScheduleRepository;
import tracker.application.settings.SettingsStore;
import tracker.domain.Allocations;
import tracker.domain.AnkenScope;
import tracker.domain.Dates;
import tracker.domain.MasterSchedule;
import tracker.domain.MasterSchedule.PhaseWork;
import tracker.domain.Role;
import tracker.domain.RuleError;
import tracker.domain.ScheduleVersion;
import tracker.domain.ScheduleVersion.PhaseRow;
import tracker.domain.Viewer;

/**
 * Step 2 of planning: start and members of each phase, its End computed from the BA work of the estimation and the allocations of
 * the team but its BALs and JMs ({@link MasterSchedule#endOf(String, String, PhaseWork, List, Allocations, tracker.domain.WorkCalendar)}); saved
 * as versions.
 */
@Service
public class MasterScheduleService {
    private final TrackerContextLoader context;
    private final EstimationRepository estimation;
    private final MasterScheduleRepository versions;
    private final AllocationService allocations;
    private final Clock clock;
    private final DetailPlanService detail;
    private final SettingsStore settings;

    public MasterScheduleService(TrackerContextLoader context, EstimationRepository estimation, MasterScheduleRepository versions,
                                 AllocationService allocations, Clock clock, DetailPlanService detail, SettingsStore settings) {
        this.detail = detail;
        this.settings = settings;
        this.context = context;
        this.estimation = estimation;
        this.versions = versions;
        this.allocations = allocations;
        this.clock = clock;
    }

    /** @param start null: the working day after the previous phase's End (not for the first phase) */
    public record PhaseRowIn(String phase, @Nullable String start, List<String> memberIds) {
    }

    /**
     * The Master schedule: the phases as the Detail plan has them now, and the versions kept by the plan's Save version.
     *
     * @param versions oldest first
     */
    public record MasterScheduleView(List<PhaseRow> phases, List<ScheduleVersion> versions) {
    }

    public MasterScheduleView view(AnkenScope scope, String epic) {
        EstimationService.load(context, scope, epic);
        return new MasterScheduleView(MasterRows.of(settings.load(), epic, detail.view(scope, epic).lines()), versions.findByEpic(epic));
    }

    /**
     * Picks the members of a phase of the plan; they show on the Master schedule.
     *
     * @throws Invalid for a phase the plan does not have, or someone who is not a member of the anken
     */
    public MasterScheduleView setMembers(AnkenScope scope, String epic, String phase, List<String> memberIds) {
        TrackerContext ctx = EstimationService.load(context, scope, epic);
        if (!MasterRows.phases(ctx.settings, epic, detail.view(scope, epic).lines()).contains(phase)) {
            throw new Invalid(phase + " is not a phase of the plan", "phase");
        }
        for (String m : memberIds) {
            if (!ctx.isMember(epic, m)) {
                throw new Invalid(ctx.notAMember(epic, m), "member_ids");
            }
        }
        List<String> ids = List.copyOf(new LinkedHashSet<>(memberIds));
        settings.update(st -> st.phaseMembers.computeIfAbsent(epic, k -> new LinkedHashMap<>()).put(phase, ids));
        return view(scope, epic);
    }

    private Map<String, PhaseWork> work(TrackerContext ctx, String epic) {
        return MasterSchedule.work(estimation.findByEpic(epic), estimation.stepEdits(epic), ctx.settings.stepWeightsOf(epic),
                ctx.settings.workingHours.hoursPerDay());
    }

    /** The rows as they would be saved; nothing is stored. */
    public List<PhaseRow> preview(AnkenScope scope, String epic, List<PhaseRowIn> phases) {
        TrackerContext ctx = EstimationService.load(context, scope, epic);
        return compute(ctx, scope, epic, phases);
    }

    private List<PhaseRow> compute(TrackerContext ctx, AnkenScope scope, String epic, List<PhaseRowIn> phases) {
        Map<String, PhaseWork> work = work(ctx, epic);
        Allocations a = allocations.counted(scope).allocations();
        Set<String> seen = new HashSet<>();
        List<PhaseRow> out = new ArrayList<>();
        for (int n = 0; n < phases.size(); n++) {
            PhaseRowIn in = phases.get(n);
            String at = "phases." + n + ".";
            if (!work.containsKey(in.phase())) {
                throw new Invalid(in.phase() + " is not a phase of the estimation", at + "phase");
            }
            if (!seen.add(in.phase())) {
                throw new Invalid(in.phase() + " is listed twice", at + "phase");
            }
            if (in.memberIds().isEmpty()) {
                throw new Invalid("Pick the members of " + in.phase(), at + "member_ids");
            }
            for (String m : in.memberIds()) {
                if (!ctx.isMember(epic, m)) {
                    throw new Invalid(ctx.notAMember(epic, m), at + "member_ids");
                }
            }
            String start = in.start();
            if (start == null || start.isBlank()) {
                if (out.isEmpty()) {
                    throw new Invalid("Enter the Start of " + in.phase(), at + "start");
                }
                start = ctx.cal.nextWork(Dates.addDays(out.getLast().end(), 1), in.memberIds().getFirst());
            }
            // the End comes from the BA work against the hours of the team but its BALs and JMs: they only review
            List<String> bas = in.memberIds().stream().filter(m -> ctx.members.get(m).role() != Role.BAL && ctx.members.get(m).role() != Role.JM)
                    .toList();
            if (bas.isEmpty()) {
                throw new Invalid("Pick a BA for " + in.phase() + ": BALs and JMs only review, so the End does not count their hours",
                        at + "member_ids");
            }
            PhaseWork w = work.get(in.phase());
            try {
                MasterSchedule.PhaseEnd end = MasterSchedule.endOf(epic, start, w, bas, a, ctx.cal);
                out.add(new PhaseRow(in.phase(), start, end.end(), w.effortH(), 0, in.memberIds()));
            } catch (RuleError e) {
                throw new Invalid(e.getMessage(), at + "member_ids");
            }
        }
        return out;
    }

    /** Saves a new version; the first one of the anken is its baseline. */
    public MasterScheduleView save(Viewer actor, AnkenScope scope, String epic, List<PhaseRowIn> phases, String reason) {
        TrackerContext ctx = EstimationService.load(context, scope, epic);
        if (reason == null || reason.isBlank()) {
            throw new Invalid("Say why the master schedule changes", "reason");
        }
        List<PhaseRow> rows = compute(ctx, scope, epic, phases);
        versions.add(new ScheduleVersion(0, epic, Instant.now(clock).toString(), actor.email(), reason.strip(), rows));
        return view(scope, epic);
    }
}
