package tracker.adapters.excel;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;

/**
 * Detects the TOOL_DATA rows of a sheet from its labels, as {@code test-management}'s detection: a header row holds a test
 * number label. Scope (when managed) and the result columns are found within {@link #HEADER_REACH} rows above or below it,
 * Scope right of the test number; the five result columns of a device share one row. When unmanaged, a result label in
 * that reach is needed. The result labels of that row, side by side, make one device's block until a label repeats; a
 * block's device name is read only over its own result columns, upwards from the result row. Data runs from the first numbered row below the
 * lowest of the test number, Scope and result rows to the last non-blank row. A sheet has one header: the first row that
 * qualifies; a test number label farther down is data. Every incomplete block is reported.
 */
final class LayoutDetection {
    private LayoutDetection() {
    }

    static final int MAX_ROW_SPAN = 100_000;
    /** How many rows above or below the test number row the Scope and result labels may stand. */
    static final int HEADER_REACH = 2;

    record Layout(boolean candidate, List<SheetConfig> blocks, List<ToolIssue> issues) {}

    /** One device's result columns on the result row: field to column, and the columns from its first to its last label. */
    record Block(Map<String, Integer> cols, int from, int to) {}

    /** @param rows the sheet's cells as trimmed text, row by row */
    static Layout detect(String sheet, List<List<String>> rows, SheetLabels labels, boolean manageScope) {
        return detect(sheet, rows, rows, labels, manageScope);
    }

    /**
     * @param rows  the sheet's cells as trimmed text, row by row
     * @param names the same cells with a merged cell's text in every cell it covers, where device names are read
     */
    static Layout detect(String sheet, List<List<String>> rows, List<List<String>> names, SheetLabels labels, boolean manageScope) {
        List<SheetConfig> out = new ArrayList<>();
        List<ToolIssue> issues = new ArrayList<>();
        boolean candidate = false;
        int scan = Math.min(rows.size(), labels.maxHeaderScanRows());
        for (int h = 0; h < scan; h++) {
            List<String> row = rows.get(h);
            int noCol = -1;
            for (int c = 0; c < row.size(); c++) {
                String v = row.get(c);
                if (!v.isEmpty() && labels.matchesHeader("test_no_col", v)) {
                    noCol = c;
                    break;
                }
            }
            if (noCol < 0) continue;
            int top = Math.max(h - HEADER_REACH, 0);
            int bottom = Math.min(h + HEADER_REACH, rows.size() - 1);
            int[] scope = manageScope ? scope(rows, h, top, bottom, noCol, labels) : null;
            if (manageScope && scope == null) continue;
            int scopeCol = scope == null ? -1 : scope[0];
            int first = Math.max(noCol, scopeCol) + 1;
            int resultRow = resultRow(rows, h, top, bottom, first, labels);
            // A revision history can have a No. column too: unmanaged, a result label must be near before a device is needed.
            if (!manageScope && resultRow < 0) continue;
            if (resultRow < 0) resultRow = h;
            int width = 0;
            for (int r = 0; r <= resultRow; r++) width = Math.max(width, rows.get(r).size());
            candidate = true;
            List<Block> blocks = blocks(rows.get(resultRow), first, width, labels);
            int lowest = Math.max(h, Math.max(resultRow, scope == null ? h : scope[1]));
            int start = firstDataRow(rows, lowest, noCol, labels);
            Integer end = null;
            for (Block block : blocks) {
                String device = device(names, resultRow, block, labels);
                if (device == null) {
                    issues.add(ToolIssue.deviceMissing(sheet, h + 1, labels, cellsAbove(rows, resultRow, block)));
                    continue;
                }
                Map<String, Integer> cols = block.cols();
                if (cols.size() < SheetLabels.RESULT_FIELDS.size()) {
                    Map<String, List<String>> missing = new LinkedHashMap<>();
                    for (String field : SheetLabels.RESULT_FIELDS) {
                        if (!cols.containsKey(field)) missing.put(field, labels.resultColumns().get(field));
                    }
                    issues.add(ToolIssue.columns(sheet, device, h + 1, missing));
                    continue;
                }
                if (end == null) {
                    int last = cols.values().stream().mapToInt(Integer::intValue).max().orElse(noCol);
                    end = lastDataRow(rows, lowest, noCol, last);
                }
                if (end < start || end - start + 1 > MAX_ROW_SPAN) {
                    issues.add(ToolIssue.block(Code.INVALID_DETECTED_RANGE, sheet, device));
                    continue;
                }
                out.add(new SheetConfig(sheet, device, start, end, ExcelCells.letter(noCol), manageScope ? ExcelCells.letter(scopeCol) : "",
                        ExcelCells.letter(cols.get("result_col")), ExcelCells.letter(cols.get("test_date_col")),
                        ExcelCells.letter(cols.get("pic_col")), ExcelCells.letter(cols.get("ticket_id_col")),
                        ExcelCells.letter(cols.get("note_col"))));
            }
            break; // a sheet has one header
        }
        return new Layout(candidate, out, issues);
    }

    /** The rows from the test number row outwards, nearest first, below before above: h, h+1, h-1, h+2, h-2. */
    private static List<Integer> nearest(int h, int top, int bottom) {
        List<Integer> out = new ArrayList<>();
        for (int d = 0; d <= HEADER_REACH; d++) {
            if (h + d <= bottom) out.add(h + d);
            if (d > 0 && h - d >= top) out.add(h - d);
        }
        return out;
    }

    /** The Scope label right of the test number column nearest the test number row, as {column, row}; null when none. */
    private static int @Nullable [] scope(List<List<String>> rows, int h, int top, int bottom, int noCol, SheetLabels labels) {
        for (int r : nearest(h, top, bottom)) {
            List<String> row = rows.get(r);
            for (int c = noCol + 1; c < row.size(); c++) {
                if (!row.get(c).isEmpty() && labels.matchesHeader("scope_col", row.get(c))) return new int[] {c, r};
            }
        }
        return null;
    }

    /** The row near the test number row with the most result labels right of {@code first} (the nearest on a tie); -1 when none. */
    private static int resultRow(List<List<String>> rows, int h, int top, int bottom, int first, SheetLabels labels) {
        int best = -1;
        int most = 0;
        for (int r : nearest(h, top, bottom)) {
            int n = 0;
            List<String> row = rows.get(r);
            for (int c = first; c < row.size(); c++) {
                String v = row.get(c);
                if (!v.isEmpty() && SheetLabels.RESULT_FIELDS.stream().anyMatch(f -> labels.matchesResultColumn(f, v))) n++;
            }
            if (n > most) {
                most = n;
                best = r;
            }
        }
        return best;
    }

    /**
     * The result labels right of {@code first} on the result row, split into blocks: labels side by side are one block, and a
     * label the current block already has starts the next one. With no label at all, one empty block covers the row.
     */
    private static List<Block> blocks(List<String> row, int first, int width, SheetLabels labels) {
        List<Block> out = new ArrayList<>();
        Map<String, Integer> cols = new LinkedHashMap<>();
        int from = -1;
        int to = -1;
        for (int c = first; c < row.size(); c++) {
            String v = row.get(c);
            if (v.isEmpty()) continue;
            String field = SheetLabels.RESULT_FIELDS.stream().filter(f -> labels.matchesResultColumn(f, v)).findFirst().orElse(null);
            if (field == null) continue;
            if (cols.containsKey(field)) {
                out.add(new Block(cols, from, to));
                cols = new LinkedHashMap<>();
            }
            if (cols.isEmpty()) from = c;
            cols.put(field, c);
            to = c;
        }
        if (!cols.isEmpty()) out.add(new Block(cols, from, to));
        if (out.isEmpty()) out.add(new Block(Map.of(), first, Math.max(width, first + 1) - 1));
        return out;
    }

    /**
     * The device name of a block, read only over its own result columns, from the row above the result row up to the first
     * row, nearest first. A cell is a name when a device family's word is in it; within {@link SheetLabels#deviceRowWindow()}
     * rows, when a family takes every other device, so is a cell over the block's first result column (a merged cell covering
     * it too), standing over the whole set. Null when none.
     */
    private static @Nullable String device(List<List<String>> names, int resultRow, Block block, SheetLabels labels) {
        int floor = Math.max(resultRow - labels.deviceRowWindow(), 0);
        for (int r = resultRow - 1; r >= 0; r--) {
            List<String> row = names.get(r);
            for (int c = block.from(); c <= block.to() && c < row.size(); c++) {
                String v = row.get(c);
                if (v.isEmpty()) continue;
                if (labels.isDevice(v) || (r >= floor && c == block.from() && labels.acceptsOtherDevices())) return v;
            }
        }
        return null;
    }

    /** For a missing device: the filled cells over the block's columns on the nearest such row above the result row, at most 5. */
    private static List<ToolIssue.SheetCell> cellsAbove(List<List<String>> rows, int resultRow, Block block) {
        for (int r = resultRow - 1; r >= 0; r--) {
            List<ToolIssue.SheetCell> cells = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = block.from(); c <= block.to() && c < row.size() && cells.size() < 5; c++) {
                if (!row.get(c).isEmpty()) cells.add(new ToolIssue.SheetCell(ExcelCells.letter(c) + (r + 1), row.get(c)));
            }
            if (!cells.isEmpty()) return cells;
        }
        return List.of();
    }

    /** 1-based: the first row below the lowest header row whose test number cell is filled and is not the header label again. */
    private static int firstDataRow(List<List<String>> rows, int header, int noCol, SheetLabels labels) {
        for (int r = header + 1; r < rows.size(); r++) {
            List<String> row = rows.get(r);
            if (noCol >= row.size()) continue;
            String v = row.get(noCol);
            if (!v.isEmpty() && !labels.matchesHeader("test_no_col", v)) {
                return r + 1;
            }
        }
        return header + 2;
    }

    /** 1-based: the last row with a cell filled from the test number column to the last result column. */
    private static int lastDataRow(List<List<String>> rows, int header, int from, int to) {
        for (int r = rows.size() - 1; r > header; r--) {
            List<String> row = rows.get(r);
            for (int c = from; c <= to && c < row.size(); c++) {
                if (!row.get(c).isEmpty()) {
                    return r + 1;
                }
            }
        }
        return header + 2;
    }
}
