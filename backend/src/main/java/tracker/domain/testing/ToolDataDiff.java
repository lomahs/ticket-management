package tracker.domain.testing;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What the detection would change about a TOOL_DATA sheet that exists: blocks matched on (sheet, device), as in
 * {@code test-management}.
 */
public final class ToolDataDiff {
    private ToolDataDiff() {
    }

    /** @param kind added, removed or changed; @param fields the TOOL_DATA columns that differ, for a changed block */
    public record BlockDiff(String sheet, String device, String kind, List<String> fields) {
    }

    /** Changed and removed blocks in the sheet's order, then the added ones in the detection's; nothing when they agree. */
    public static List<BlockDiff> diff(List<SheetConfig> existing, List<SheetConfig> detected) {
        Map<List<String>, SheetConfig> found = new LinkedHashMap<>();
        detected.forEach(c -> found.put(List.of(c.sheet(), c.device()), c));
        Map<List<String>, SheetConfig> have = new LinkedHashMap<>();
        existing.forEach(c -> have.put(List.of(c.sheet(), c.device()), c));
        List<BlockDiff> out = new ArrayList<>();
        have.forEach((k, mine) -> {
            SheetConfig theirs = found.get(k);
            if (theirs == null) {
                out.add(new BlockDiff(mine.sheet(), mine.device(), "removed", List.of()));
                return;
            }
            List<String> fields = SheetConfig.COLUMNS.subList(2, SheetConfig.COLUMNS.size()).stream()
                    .filter(f -> !mine.get(f).equals(theirs.get(f))).toList();
            if (!fields.isEmpty()) {
                out.add(new BlockDiff(mine.sheet(), mine.device(), "changed", fields));
            }
        });
        found.forEach((k, c) -> {
            if (!have.containsKey(k)) {
                out.add(new BlockDiff(c.sheet(), c.device(), "added", List.of()));
            }
        });
        return out;
    }
}
