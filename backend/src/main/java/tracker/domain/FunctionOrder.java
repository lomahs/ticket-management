package tracker.domain;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;

/** The order of the functions of each Task on the Detail plan, as it was dragged there. A function is its name under its Task. */
public final class FunctionOrder {
    /** @param taskKey the Task the function is under; empty for a row without one */
    public record Place(String taskKey, String functionName, int position) {
        public Place {
            functionName = functionName.strip().toLowerCase(Locale.ROOT);
        }
    }

    private final Map<List<String>, Integer> places = new HashMap<>();

    public FunctionOrder(List<Place> places) {
        places.forEach(p -> this.places.put(List.of(p.taskKey(), p.functionName()), p.position()));
    }

    /** The place of a function among those of its Task; null when it was never ordered. */
    public @Nullable Integer of(@Nullable String taskKey, String functionName) {
        Place p = new Place(taskKey == null ? "" : taskKey, functionName, 0);
        return places.get(List.of(p.taskKey(), p.functionName()));
    }

    /**
     * {@code items} with those of each Task in their order, in the slots the Task's items had; the ones never ordered come after,
     * as they were.
     */
    public <T> List<T> sort(List<T> items, Function<T, @Nullable String> taskOf, Function<T, String> functionOf) {
        Map<String, List<T>> byTask = new HashMap<>();
        for (T i : items) {
            byTask.computeIfAbsent(Text.orElse(taskOf.apply(i), ""), k -> new ArrayList<>()).add(i);
        }
        byTask.forEach((task, own) -> own.sort(Comparator.comparing(i -> of(task, functionOf.apply(i)), Comparator.nullsLast(Comparator.naturalOrder()))));
        Map<String, Integer> next = new HashMap<>();
        List<T> out = new ArrayList<>();
        for (T i : items) {
            String task = Text.orElse(taskOf.apply(i), "");
            out.add(byTask.get(task).get(next.merge(task, 1, Integer::sum) - 1));
        }
        return out;
    }
}
