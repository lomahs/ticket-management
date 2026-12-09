package tracker.domain;

import java.util.List;

import org.jspecify.annotations.Nullable;

/**
 * One saved master schedule of an anken, kept by the Detail plan's Save version: its phases as the plan had them then.
 *
 * @param savedBy the e-mail of the admin who saved it
 */
public record ScheduleVersion(long id, String epicKey, String savedAt, String savedBy, String reason, List<PhaseRow> phases) {

    public ScheduleVersion {
        phases = List.copyOf(phases);
    }

    /**
     * A phase as the Detail plan has it.
     *
     * @param start      the first day with planned hours on any of its steps or tickets; null when it has none
     * @param end        the last such day
     * @param baEffortH  its Planned effort the BA carries (Settings › Step weights)
     * @param balEffortH the same for the BAL
     * @param memberIds  the members picked for the phase on the Master schedule
     */
    public record PhaseRow(String phase, @Nullable String start, @Nullable String end, double baEffortH, double balEffortH,
                           List<String> memberIds) {
        public PhaseRow {
            memberIds = List.copyOf(memberIds);
        }
    }
}
