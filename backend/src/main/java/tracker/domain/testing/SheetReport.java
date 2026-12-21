package tracker.domain.testing;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;

import org.jspecify.annotations.Nullable;

import tracker.domain.testing.ToolIssue.SheetCell;

/**
 * One-based observations from a sheet. An absent check was not evaluated. expectedHeader is present only when
 * a sheet listed in TOOL_DATA has no qualifying header. A removed sheet has no observations.
 */
public record SheetReport(String sheet, boolean inWorkbook, @Nullable Check testNo, @Nullable Check scope, @Nullable Check result,
                          @Nullable Check device, List<BlockReport> blocks, @Nullable Map<String, List<String>> expectedHeader) {
    public SheetReport {
        blocks = List.copyOf(blocks);
    }

    public enum State {
        OK, NG, SKIPPED
    }

    public enum Reason {
        MISSING, INVALID, MANY, DUPLICATE, DUPLICATE_IN_TOOL_DATA, RANGE, WRONG_ORDER, CHANGED, NOT_IN_TOOL_DATA, NOT_ON_SHEET
    }

    /** One header or row range may have several differences. */
    public record Difference(String field, String device, String toolValue, String sheetValue) {}

    public record Check(State state, @Nullable Integer row, @Nullable String ref, @Nullable String text, @Nullable Reason reason,
                        @Nullable List<String> expected, List<Difference> differences, @Nullable List<SheetCell> cells) {
        public static Check ok(@Nullable Integer row, @Nullable String ref, @Nullable String text) {
            return new Check(State.OK, row, ref, text, null, null, List.of(), null);
        }

        public static Check skipped(@Nullable Integer row, @Nullable String ref, @Nullable String text) {
            return new Check(State.SKIPPED, row, ref, text, null, null, List.of(), null);
        }

        public static Check missing(@Nullable Integer row, List<String> expected, List<SheetCell> seen) {
            return new Check(State.NG, row, null, null, Reason.MISSING, List.copyOf(expected), List.of(), List.copyOf(seen));
        }

        public static Check ng(Check found, Reason reason, @Nullable List<SheetCell> cells) {
            return new Check(State.NG, found.row, found.ref, found.text, reason, found.expected, found.differences,
                    cells == null ? found.cells : List.copyOf(cells));
        }

        Check changed(ToolIssue issue) {
            List<Difference> changes = new ArrayList<>(differences);
            changes.add(new Difference(issue.field(), issue.device(), issue.toolValue(), issue.sheetValue()));
            return new Check(State.NG, row, ref, text, Reason.CHANGED, expected, List.copyOf(changes), cells);
        }

        boolean failed() {
            return state == State.NG;
        }
    }

    /** Blocks are numbered left to right. Unnumbered rows are entries from TOOL_DATA. */
    public record BlockReport(@Nullable Integer no, @Nullable String from, @Nullable String to, @Nullable Check device,
                              @Nullable Check rows, Map<String, Check> columns, @Nullable Check order) {
        public BlockReport {
            columns = java.util.Collections.unmodifiableMap(new LinkedHashMap<>(columns));
        }

        int errors() {
            return (int) Stream.concat(Stream.of(device, rows, order), columns.values().stream())
                    .filter(c -> c != null && c.failed()).count();
        }

        BlockReport apply(ToolIssue issue) {
            // Only a fully validated block participated in duplicates() or diff().
            if (device == null || rows == null || rows.reason() == Reason.RANGE || !issue.device().equals(device.text())) return this;
            if (issue.code() != ToolIssue.Code.FIELD_CHANGED) {
                Reason reason = issue.code() == ToolIssue.Code.DUPLICATE_BLOCK ? Reason.DUPLICATE : Reason.NOT_IN_TOOL_DATA;
                return new BlockReport(no, from, to, Check.ng(device, reason, null), rows, columns, order);
            }
            String field = issue.field();
            if ("start_row".equals(field) || "end_row".equals(field)) {
                return new BlockReport(no, from, to, device, rows.changed(issue), columns, order);
            }
            Map<String, Check> updated = new LinkedHashMap<>(columns);
            updated.put(field, columns.get(field).changed(issue));
            return new BlockReport(no, from, to, device, rows, updated, order);
        }
    }

    /** A missing sheet or a wholly missing header has one cross of its own. */
    public int errors() {
        int standalone = (!inWorkbook && blocks.isEmpty()) || (expectedHeader != null && testNo == null) ? 1 : 0;
        int fields = (int) Stream.of(testNo, scope, result, device).filter(c -> c != null && c.failed()).count();
        return standalone + fields + blocks.stream().mapToInt(BlockReport::errors).sum();
    }

    private SheetReport stored(ToolIssue issue, Reason reason) {
        List<BlockReport> updated = new ArrayList<>(blocks);
        Check entry = Check.ng(Check.ok(null, null, issue.device()), reason, null);
        updated.add(new BlockReport(null, null, null, entry, null, Map.of(), null));
        return new SheetReport(sheet, inWorkbook, testNo, scope, result, device, updated, expectedHeader);
    }

    private SheetReport apply(ToolIssue issue) {
        if (issue.code() == ToolIssue.Code.BLOCK_REMOVED) return stored(issue, Reason.NOT_ON_SHEET);
        if ("test_no_col".equals(issue.field())) {
            return new SheetReport(sheet, true, testNo.changed(issue), scope, result, device, blocks, expectedHeader);
        }
        if ("scope_col".equals(issue.field())) {
            return new SheetReport(sheet, true, testNo, scope.changed(issue), result, device, blocks, expectedHeader);
        }
        return new SheetReport(sheet, true, testNo, scope, result, device, blocks.stream().map(b -> b.apply(issue)).toList(), expectedHeader);
    }

    /** Layout issues are already on their checks. Apply only the comparisons made after detection. */
    public static List<SheetReport> failing(List<String> order, Map<String, SheetReport> read, List<ToolIssue> storedDuplicates,
                                            List<ToolIssue> detectedDuplicates, List<ToolIssue> differences) {
        Map<String, SheetReport> out = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        out.putAll(read);
        List<String> names = new ArrayList<>(order);
        for (ToolIssue issue : storedDuplicates) {
            SheetReport report = out.computeIfAbsent(issue.sheet(), name -> absent(name, names));
            out.put(report.sheet(), report.stored(issue, Reason.DUPLICATE_IN_TOOL_DATA));
        }
        for (ToolIssue issue : detectedDuplicates) {
            out.put(issue.sheet(), out.get(issue.sheet()).apply(issue));
        }
        for (ToolIssue issue : differences) {
            if (issue.code() == ToolIssue.Code.SHEET_REMOVED) {
                out.computeIfAbsent(issue.sheet(), name -> absent(name, names));
            } else {
                out.put(issue.sheet(), out.get(issue.sheet()).apply(issue));
            }
        }
        return names.stream().map(out::get).filter(r -> r != null && r.errors() > 0).toList();
    }

    private static SheetReport absent(String name, List<String> names) {
        names.add(name);
        return new SheetReport(name, false, null, null, null, null, List.of(), null);
    }
}
