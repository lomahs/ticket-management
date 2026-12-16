package tracker.adapters.excel;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;

/**
 * Detects the TOOL_DATA rows of a sheet from its labels, as {@code test-management}'s detection: a header row holds a test
 * number label with Scope to its right when managed, or at least one result label on that row or the next when unmanaged.
 * The row with the most device cells in the window above it names the devices;
 * each device's five result columns are found on the header row or the row below, between its device cell and the next;
 * data runs from the first numbered row below the header to the last non-blank row. Every incomplete block is reported.
 */
final class LayoutDetection {
    private LayoutDetection() {
    }

    static final int MAX_ROW_SPAN = 100_000;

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
            int scopeCol = -1;
            for (int c = 0; c < row.size(); c++) {
                String v = row.get(c);
                if (v.isEmpty()) continue;
                if (noCol < 0 && labels.matchesHeader("test_no_col", v)) {
                    noCol = c;
                    if (!manageScope) break;
                } else if (noCol >= 0 && labels.matchesHeader("scope_col", v)) {
                    scopeCol = c;
                    break;
                }
            }
            if (manageScope && noCol >= 0 && scopeCol < 0) scopeCol = scopeBelow(rows, h, noCol, labels);
            if (noCol < 0 || (manageScope && scopeCol < 0)) continue;
            int width = Math.max(row.size(), h + 1 < rows.size() ? rows.get(h + 1).size() : 0);
            // A revision history can have a No. column too. Check both header rows before requiring a device.
            if (!manageScope && subColumns(rows, h, 0, width, labels).isEmpty()) continue;
            candidate = true;
            List<int[]> devices = deviceRow(rows, h, Math.max(noCol, scopeCol) + 1, width, labels);
            if (devices.isEmpty()) {
                issues.add(ToolIssue.deviceMissing(sheet, h + 1, labels, cellsAbove(rows, h, Math.max(noCol, scopeCol) + 1, labels)));
                continue;
            }
            int start = firstDataRow(rows, h, noCol, labels);
            Integer end = null;
            for (int p = 0; p < devices.size(); p++) {
                int deviceCol = devices.get(p)[0];
                int blockEnd = p + 1 < devices.size() ? devices.get(p + 1)[0] : width;
                Map<String, Integer> cols = subColumns(rows, h, deviceCol, blockEnd, labels);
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
                    end = lastDataRow(rows, h, noCol, last);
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
        }
        return new Layout(candidate, out, issues);
    }

    /**
     * The Scope column on the row below a test number label merged over two rows: that row's test number cell is blank
     * (only a merge's top-left cell holds its value) and a scope label is to its right; -1 when there is none.
     */
    private static int scopeBelow(List<List<String>> rows, int header, int noCol, SheetLabels labels) {
        if (header + 1 >= rows.size()) return -1;
        List<String> below = rows.get(header + 1);
        if (noCol < below.size() && !below.get(noCol).isEmpty()) return -1;
        for (int c = noCol + 1; c < below.size(); c++) {
            if (!below.get(c).isEmpty() && labels.matchesHeader("scope_col", below.get(c))) return c;
        }
        return -1;
    }

    /**
     * The device cells of the row above the header with the most of them, as {column, row}, left to right. A cell is a device
     * when a device family's word is in it, or, when a family takes every other device, when it stands right of the test
     * number (and Scope) columns over a full set of result columns: from it to the next filled cell of its row. With none in
     * the window, the nearest row farther up with a device family's word counts, up to the header of a table above.
     */
    private static List<int[]> deviceRow(List<List<String>> rows, int header, int first, int width, SheetLabels labels) {
        int floor = Math.max(header - labels.deviceRowWindow(), 0);
        List<int[]> best = List.of();
        for (int r = header - 1; r >= floor; r--) {
            List<int[]> found = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                String v = row.get(c);
                if (v.isEmpty()) continue;
                if (labels.isDevice(v) || (labels.acceptsOtherDevices() && c >= first
                        && subColumns(rows, header, c, nextFilled(row, c, width), labels).size() == SheetLabels.RESULT_FIELDS.size())) {
                    found.add(new int[] {c, r});
                }
            }
            if (found.size() > best.size()) best = found;
        }
        for (int r = floor - 1; best.isEmpty() && r >= 0 && !isHeader(rows.get(r), labels); r--) {
            List<int[]> found = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                if (!row.get(c).isEmpty() && labels.isDevice(row.get(c))) found.add(new int[] {c, r});
            }
            best = found;
        }
        return best;
    }

    /** A row with the test number label: the header of a table above, where a search upwards stops. */
    private static boolean isHeader(List<String> row, SheetLabels labels) {
        return row.stream().anyMatch(v -> !v.isEmpty() && labels.matchesHeader("test_no_col", v));
    }

    /** For a missing device: the filled cells right of {@code first} on the nearest such row above the header, at most 5. */
    private static List<ToolIssue.SheetCell> cellsAbove(List<List<String>> rows, int header, int first, SheetLabels labels) {
        for (int r = header - 1; r >= 0 && !isHeader(rows.get(r), labels); r--) {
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

    private static Map<String, Integer> subColumns(List<List<String>> rows, int header, int from, int to, SheetLabels labels) {
        Map<String, Integer> found = new HashMap<>();
        for (int r = header; r <= header + 1 && r < rows.size(); r++) {
            List<String> row = rows.get(r);
            for (int c = from; c < Math.min(to, row.size()); c++) {
                String v = row.get(c);
                if (v.isEmpty()) continue;
                for (String field : SheetLabels.RESULT_FIELDS) {
                    if (!found.containsKey(field) && labels.matchesResultColumn(field, v)) {
                        found.put(field, c);
                    }
                }
            }
        }
        return found;
    }

    /** 1-based: the first row below the header whose test number cell is filled and is not the header label again. */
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
