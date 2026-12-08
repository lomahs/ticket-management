package tracker.application.service;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Map;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

import tracker.application.AppError.Invalid;
import tracker.application.settings.SettingsStore;
import tracker.domain.AutoAllocSettings;
import tracker.domain.Text;

/** The Auto allocate settings of an anken (Detail plan › Auto allocate settings). */
@Service
public class AutoAllocSettingsService {
    private final SettingsStore settings;

    public AutoAllocSettingsService(SettingsStore settings) {
        this.settings = settings;
    }

    public AutoAllocSettings get(String epic) {
        return settings.load().autoAllocationOf(epic);
    }

    /**
     * Saves them whole: a phase without a date, an empty max effort or an empty max tasks removes it.
     *
     * @throws Invalid on a date that is not yyyy-MM-dd, a max effort below 0, a max tasks below 1 or an unknown group
     */
    public AutoAllocSettings save(String epic, Map<String, @Nullable String> phaseStart, @Nullable Double maxEffortBa,
                                  @Nullable Double maxEffortBal, Map<String, @Nullable Integer> maxTasks, @Nullable Double underEffortH) {
        Map<String, String> starts = new LinkedHashMap<>();
        phaseStart.forEach((phase, day) -> {
            if (Text.hasText(day)) {
                try {
                    LocalDate.parse(day);
                } catch (DateTimeParseException e) {
                    throw new Invalid("The start of " + phase + " is not a date", "phase_start." + phase);
                }
                starts.put(phase, day);
            }
        });
        check(maxEffortBa, "max_effort_ba");
        check(maxEffortBal, "max_effort_bal");
        Map<String, Integer> caps = new LinkedHashMap<>();
        maxTasks.forEach((group, n) -> {
            if (!AutoAllocSettings.GROUPS.containsKey(group)) {
                throw new Invalid("Unknown task group " + group, "max_tasks");
            }
            if (n != null) {
                if (n < 1) {
                    throw new Invalid("The most tasks a day is 1 or more", "max_tasks." + group);
                }
                caps.put(group, n);
            }
        });
        double under = underEffortH == null ? AutoAllocSettings.DEFAULT_UNDER_EFFORT_H : underEffortH;
        if (!(under >= 0)) {
            throw new Invalid("The under-effort margin is 0 hours or more", "under_effort_h");
        }
        AutoAllocSettings a = new AutoAllocSettings(starts, maxEffortBa, maxEffortBal, caps, under);
        settings.update(s -> s.autoAllocation.put(epic, a));
        return a;
    }

    private static void check(@Nullable Double h, String field) {
        if (h != null && !(h >= 0)) {
            throw new Invalid("The max effort a day is 0 hours or more", field);
        }
    }
}
