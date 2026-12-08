package tracker.domain;

import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.Map;

import org.jspecify.annotations.Nullable;

/**
 * How Auto allocate fills an anken's detail plan (Detail plan › Auto allocate settings).
 *
 * @param phaseStart   phase → the day Auto allocate starts it, in place of the master schedule's Start
 * @param maxEffortBa  the hours a BA is given a day, in place of the allocation (× the share of the day they work); null: the allocation
 * @param maxEffortBal the same for a BAL
 * @param maxTasks     group ("create", "balr", "jmr", "fix") → the most tasks a member takes a day; a group missing has no cap
 * @param underEffortH a day left short by a task cap is marked when its plan is this many hours or more below the max effort
 */
public record AutoAllocSettings(Map<String, String> phaseStart, @Nullable Double maxEffortBa, @Nullable Double maxEffortBal,
                                Map<String, Integer> maxTasks, double underEffortH) {
    public static final double DEFAULT_UNDER_EFFORT_H = 2;
    public static final AutoAllocSettings DEFAULT = new AutoAllocSettings(Map.of(), null, null, Map.of(), DEFAULT_UNDER_EFFORT_H);

    /** The group keys, in the order the settings show them. */
    public static final Map<String, DetailScheduler.Group> GROUPS = groups();

    public AutoAllocSettings {
        phaseStart = phaseStart == null ? Map.of() : new LinkedHashMap<>(phaseStart);
        maxTasks = maxTasks == null ? Map.of() : new LinkedHashMap<>(maxTasks);
    }

    private static Map<String, DetailScheduler.Group> groups() {
        Map<String, DetailScheduler.Group> g = new LinkedHashMap<>();
        g.put("create", DetailScheduler.Group.CREATE);
        g.put("balr", DetailScheduler.Group.BAL_REVIEW);
        g.put("jmr", DetailScheduler.Group.JM_REVIEW);
        g.put("fix", DetailScheduler.Group.FIX);
        return g;
    }

    public DetailScheduler.Limits limits() {
        Map<DetailScheduler.Group, Integer> out = new EnumMap<>(DetailScheduler.Group.class);
        maxTasks.forEach((k, v) -> {
            DetailScheduler.Group g = GROUPS.get(k);
            if (g != null && v != null) {
                out.put(g, v);
            }
        });
        return new DetailScheduler.Limits(out);
    }

    /** The max effort of a role; null for another role or when none is set. */
    public @Nullable Double maxEffortOf(@Nullable Role role) {
        return role == Role.BA ? maxEffortBa : role == Role.BAL ? maxEffortBal : null;
    }

    /**
     * The hours a member may be given on a day: their role's max effort × the share of the day they work, else {@code base}
     * (the allocation).
     */
    public DetailScheduler.Hours hours(DetailScheduler.Hours base, Map<String, Role> roles, WorkCalendar cal) {
        if (maxEffortBa == null && maxEffortBal == null) {
            return base;
        }
        return (m, d) -> {
            Double max = maxEffortOf(roles.get(m));
            return max == null ? base.on(m, d) : max * cal.capacityFactor(m, d);
        };
    }
}
