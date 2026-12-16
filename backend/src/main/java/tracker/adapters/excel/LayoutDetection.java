package tracker.adapters.excel;

import java.util.ArrayList;
import java.util.HashMap;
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
 * that reach is needed. The row with the most device cells in the window above the result row names the devices; each
 * device's result columns lie between its device cell and the next. Data runs from the first numbered row below the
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

    /** @param rows the sheet's cells as trimmed text, row by row */
    static Layout detect(String sheet, List<List<String>> rows, SheetLabels labels, boolean manageScope) {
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
            int width = rows.get(resultRow).size();
            candidate = true;
            List<int[]> devices = deviceRow(rows, resultRow, first, width, labels);
            if (devices.isEmpty()) {
                issues.add(ToolIssue.deviceMissing(sheet, h + 1, labels, cellsAbove(rows, resultRow, first)));
                break;
            }
            int lowest = Math.max(h, Math.max(resultRow, scope == null ? h : scope[1]));
            int start = firstDataRow(rows, lowest, noCol, labels);
            Integer end = null;
            for (int p = 0; p < devices.size(); p++) {
                int deviceCol = devices.get(p)[0];
                int blockEnd = p + 1 < devices.size() ? devices.get(p + 1)[0] : width;
                Map<String, Integer> cols = subColumns(rows.get(resultRow), deviceCol, blockEnd, labels);
                String device = rows.get(devices.get(p)[1]).get(deviceCol);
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
     * The device cells of the row above the result row with the most of them, as {column, row}, left to right. A cell is a
     * device when a device family's word is in it, or, when a family takes every other device, when it stands right of the
     * test number (and Scope) columns over a full set of result columns: from it to the next filled cell of its row. With
     * none in the window, the nearest row farther up with a device family's word counts, up to the first row.
     */
    private static List<int[]> deviceRow(List<List<String>> rows, int resultRow, int first, int width, SheetLabels labels) {
        int floor = Math.max(resultRow - labels.deviceRowWindow(), 0);
        List<int[]> best = List.of();
        for (int r = resultRow - 1; r >= floor; r--) {
            List<int[]> found = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                String v = row.get(c);
                if (v.isEmpty()) continue;
                if (labels.isDevice(v) || (labels.acceptsOtherDevices() && c >= first
                        && subColumns(rows.get(resultRow), c, nextFilled(row, c, width), labels).size() == SheetLabels.RESULT_FIELDS.size())) {
                    found.add(new int[] {c, r});
                }
            }
            if (found.size() > best.size()) best = found;
        }
        for (int r = floor - 1; best.isEmpty() && r >= 0; r--) {
            List<int[]> found = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                if (!row.get(c).isEmpty() && labels.isDevice(row.get(c))) found.add(new int[] {c, r});
            }
            best = found;
        }
        return best;
    }

    /** For a missing device: the filled cells right of {@code first} on the nearest such row above the result row, at most 5. */
    private static List<ToolIssue.SheetCell> cellsAbove(List<List<String>> rows, int resultRow, int first) {
        for (int r = resultRow - 1; r >= 0; r--) {
            List<ToolIssue.SheetCell> cells = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = first; c < row.size() && cells.size() < 5; c++) {
                if (!row.get(c).isEmpty()) cells.add(new ToolIssue.SheetCell(ExcelCells.letter(c) + (r + 1), row.get(c)));
            }
            if (!cells.isEmpty()) return cells;
        }
        return List.of();
    }

    /** The column of the next filled cell right of {@code c}, or {@code width}. */
    private static int nextFilled(List<String> row, int c, int width) {
        for (int n = c + 1; n < row.size(); n++) {
            if (!row.get(n).isEmpty()) return n;
        }
        return Math.max(width, row.size());
    }

    /** The result columns of one device on the result row, between {@code from} and {@code to}. */
    private static Map<String, Integer> subColumns(List<String> row, int from, int to, SheetLabels labels) {
        Map<String, Integer> found = new HashMap<>();
        for (int c = from; c < Math.min(to, row.size()); c++) {
            String v = row.get(c);
            if (v.isEmpty()) continue;
            for (String field : SheetLabels.RESULT_FIELDS) {
                if (!found.containsKey(field) && labels.matchesResultColumn(field, v)) {
                    found.put(field, c);
                }
            }
        }
        return found;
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
