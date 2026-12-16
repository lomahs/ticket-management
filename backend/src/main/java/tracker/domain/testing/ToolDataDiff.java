package tracker.domain.testing;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

import tracker.domain.testing.ToolIssue.Code;

/** Compares validated TOOL_DATA blocks by sheet and device. */
public final class ToolDataDiff {
    private ToolDataDiff() {
    }

    // Match Excel sheet names the same way as Workbook.getSheet, preserving the original spelling in issues.
    private static final Comparator<SheetConfig> BY_BLOCK = Comparator
            .comparing(SheetConfig::sheet, String.CASE_INSENSITIVE_ORDER).thenComparing(SheetConfig::device);

    public static List<ToolIssue> duplicates(List<SheetConfig> blocks) {
        Set<SheetConfig> seen = new TreeSet<>(BY_BLOCK);
        Set<SheetConfig> reported = new TreeSet<>(BY_BLOCK);
        List<ToolIssue> issues = new ArrayList<>();
        for (SheetConfig block : blocks) {
            if (!seen.add(block) && reported.add(block)) {
                issues.add(ToolIssue.block(Code.DUPLICATE_BLOCK, block.sheet(), block.device()));
            }
        }
        return issues;
    }

    /** Keep usable scope mappings on matching blocks so an unrelated Update preserves them while Scope is off. */
    public static List<SheetConfig> retainScopeColumns(List<SheetConfig> existing, List<SheetConfig> detected) {
        Map<SheetConfig, String> mappings = new TreeMap<>(BY_BLOCK);
        existing.forEach(b -> mappings.put(b, b.scopeCol()));
        return detected.stream().map(b -> b.withScopeCol(mappings.getOrDefault(b, ""))).toList();
    }

    /** Changes in TOOL_DATA order followed by additions in detection order. */
    public static List<ToolIssue> diff(List<SheetConfig> existing, List<SheetConfig> detected, Set<String> sheets) {
        Set<String> present = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        present.addAll(sheets);
        Map<SheetConfig, SheetConfig> remaining = new TreeMap<>(BY_BLOCK);
        detected.forEach(c -> remaining.put(c, c));
        Set<String> removed = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        List<ToolIssue> issues = new ArrayList<>();
        for (SheetConfig stored : existing) {
            SheetConfig found = remaining.remove(stored);
            if (!present.contains(stored.sheet())) {
                if (removed.add(stored.sheet())) issues.add(ToolIssue.block(Code.SHEET_REMOVED, stored.sheet(), null));
            } else if (found == null) {
                issues.add(ToolIssue.block(Code.BLOCK_REMOVED, stored.sheet(), stored.device()));
            } else {
                for (String field : SheetConfig.COLUMNS.subList(2, SheetConfig.COLUMNS.size())) {
                    if (!stored.get(field).equals(found.get(field))) issues.add(ToolIssue.changed(stored, found, field));
                }
            }
        }
        for (SheetConfig block : detected) {
            if (remaining.containsKey(block)) issues.add(ToolIssue.block(Code.BLOCK_ADDED, block.sheet(), block.device()));
        }
        return List.copyOf(issues);
    }
}
