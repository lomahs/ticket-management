package tracker.application.service;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;

import org.springframework.stereotype.Service;

import tracker.application.AppError.Invalid;
import tracker.application.TrackerContext;
import tracker.application.TrackerContextLoader;
import tracker.application.ports.MasterScheduleRepository;
import tracker.application.settings.SettingsStore;
import tracker.domain.AnkenScope;
import tracker.domain.ScheduleVersion;
import tracker.domain.ScheduleVersion.PhaseRow;

/**
 * Planning › Master schedule: made from the Detail plan ({@link MasterRows}), it follows every change of the plan; the members of
 * each phase are picked here, and the plan's Save version keeps a version of it.
 */
@Service
public class MasterScheduleService {
    private final TrackerContextLoader context;
    private final MasterScheduleRepository versions;
    private final DetailPlanService detail;
    private final SettingsStore settings;

    public MasterScheduleService(TrackerContextLoader context, MasterScheduleRepository versions, DetailPlanService detail,
                                 SettingsStore settings) {
        this.context = context;
        this.versions = versions;
        this.detail = detail;
        this.settings = settings;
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
}
