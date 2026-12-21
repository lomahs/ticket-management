package tracker.adapters.excel;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.SheetReport;
import tracker.domain.testing.SheetReport.BlockReport;
import tracker.domain.testing.SheetReport.Check;
import tracker.domain.testing.SheetReport.Reason;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;

/**
 * Detects the TOOL_DATA rows of a sheet from its labels, as {@code test-management}'s detection: a header row holds a test
 * number label. Scope (when managed) is found within {@link #HEADER_REACH} rows above or below it, right of the test number.
 * The result row is the first row in that reach, nearest first, with at least two result labels; every device's result
 * columns are on it (when unmanaged, a result row is needed). A block starts at Result, Test date or PIC and extends
 * until a label repeats. One device row serves every block, read only over the result columns: the row set by
 * {@link SheetLabels#deviceRowWindow()} when a Device families word is on it, otherwise the nearest such row above. A block
 * with nothing on the device row has no device to test; a text no family word matches, or two names, is an error. Data runs
 * from the first numbered row below the lowest of the test number, Scope and result rows to the last non-blank row. A sheet
 * has one header, the row with the result columns (2026-12-20: "Header là dòng chứa Result Columns"): a test number row
 * with no result row near it is passed over; once found, a test number label farther down is data.
 */
final class LayoutDetection {
    private LayoutDetection() {
    }

    static final int MAX_ROW_SPAN = 100_000;
    /** How many rows above or below the test number row the Scope and result labels may stand. */
    static final int HEADER_REACH = 2;
    /** How many result labels a row needs to be the result row. */
    static final int MIN_RESULT_LABELS = 2;

    record Layout(boolean candidate, List<SheetConfig> blocks, List<ToolIssue> issues, @Nullable SheetReport report,
                  @Nullable Check partialNo) {
        /** Only a sheet already referenced by TOOL_DATA gets its own missing-header issue. */
        SheetReport missingHeader(ToolIssue header, SheetLabels labels) {
            Check scope = null;
            Check result = null;
            if (partialNo != null) {
                if (header.labels().containsKey("scope_col")) {
                    scope = Check.missing(null, header.labels().get("scope_col"), List.of());
                } else {
                    result = missingResults(labels);
                }
            }
            return new SheetReport(header.sheet(), true, partialNo, scope, result, null, List.of(), header.labels());
        }
    }

    interface DeviceRef {
        String at(int row, int col);
    }

    private static Check missingResults(SheetLabels labels) {
        return Check.missing(null, SheetLabels.RESULT_FIELDS.stream().flatMap(f -> labels.resultColumns().get(f).stream()).toList(), List.of());
    }

    /** One device's result columns on the result row: field to column, and the columns from its first to its last label. */
    record Block(Map<String, Integer> cols, int from, int to) {
        /** Only called for complete blocks. Keep the actual cells in sheet order for Details. */
        Check order(List<String> line, int resultRow) {
            Check check = Check.ok(resultRow + 1, null, null);
            int previous = -1;
            for (String field : SheetLabels.RESULT_FIELDS) {
                int column = cols.get(field);
                if (column <= previous) {
                    var cells = cols.values().stream().map(c ->
                            new ToolIssue.SheetCell(ExcelCells.letter(c) + (resultRow + 1), line.get(c))).toList();
                    return Check.ng(check, Reason.WRONG_ORDER, cells);
                }
                previous = column;
            }
            return check;
        }
    }

    private record ResultRow(int index, List<Block> blocks) {}

    /** @param rows the sheet's cells as trimmed text, row by row */
    static Layout detect(String sheet, List<List<String>> rows, SheetLabels labels, boolean manageScope) {
        return detect(sheet, rows, rows, labels, manageScope, (r, c) -> ExcelCells.letter(c) + (r + 1));
    }

    /**
     * @param rows  the sheet's cells as trimmed text, row by row
     * @param names the same cells with a merged cell's text in every cell it covers, where device names are read
     */
    static Layout detect(String sheet, List<List<String>> rows, List<List<String>> names, SheetLabels labels, boolean manageScope, DeviceRef ref) {
        List<SheetConfig> out = new ArrayList<>();
        List<ToolIssue> issues = new ArrayList<>();
        boolean candidate = false;
        SheetReport report = null;
        Check partialNo = null;
        // A managed No. and Scope row with no result columns near it: reported only when no row below has them.
        ToolIssue noResults = null;
        SheetReport noResultsReport = null;
        boolean header = false;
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
            Check testNo = Check.ok(h + 1, ExcelCells.letter(noCol) + (h + 1), row.get(noCol));
            if (partialNo == null) partialNo = testNo;
            int top = Math.max(h - HEADER_REACH, 0);
            int bottom = Math.min(h + HEADER_REACH, rows.size() - 1);
            int[] scope = manageScope ? scope(rows, h, top, bottom, noCol, labels) : null;
            if (manageScope && scope == null) continue;
            int scopeCol = scope == null ? -1 : scope[0];
            int first = Math.max(noCol, scopeCol) + 1;
            ResultRow foundRow = resultRow(rows, h, top, bottom, first, labels);
            // A revision history can have a No. column too: unmanaged, a result label must be near before a device is needed.
            if (!manageScope && foundRow == null) continue;
            candidate = true;
            Check scopeCheck = scope == null ? null
                    : Check.ok(scope[1] + 1, ExcelCells.letter(scope[0]) + (scope[1] + 1), rows.get(scope[1]).get(scope[0]));
            if (foundRow == null) { // managed: the Scope label is there, the result columns are not; the header may be farther down
                if (noResults == null) {
                    noResults = ToolIssue.columns(sheet, null, h + 1, labels.resultColumns());
                    noResultsReport = new SheetReport(sheet, true, testNo, scopeCheck, missingResults(labels), null, List.of(), null);
                }
                continue;
            }
            header = true;
            int resultRow = foundRow.index();
            List<Block> blocks = foundRow.blocks();
            int lowest = Math.max(h, Math.max(resultRow, scope == null ? h : scope[1]));
            int start = firstDataRow(rows, lowest, noCol, labels);
            Integer end = null;
            int from = blocks.getFirst().from();
            int to = blocks.getLast().to();
            Check result = Check.ok(resultRow + 1, ExcelCells.letter(from) + (resultRow + 1) + ":" + ExcelCells.letter(to) + (resultRow + 1), null);
            List<BlockReport> reports = new ArrayList<>();
            int deviceRow = deviceRow(names, resultRow, from, to, labels);
            if (deviceRow < 0) {
                List<ToolIssue.SheetCell> seen = cellsAbove(rows, resultRow, from, to);
                issues.add(ToolIssue.deviceMissing(sheet, h + 1, labels, seen));
                for (int i = 0; i < blocks.size(); i++) reports.add(blockReport(i, blocks.get(i), rows.get(resultRow), resultRow, null, null));
                report = new SheetReport(sheet, true, testNo, scopeCheck, result,
                        Check.missing(null, labels.deviceKeywords(), seen), reports, null);
                break;
            }
            Check deviceRowCheck = Check.ok(deviceRow + 1, null, null);
            for (int i = 0; i < blocks.size(); i++) {
                Block block = blocks.get(i);
                List<ToolIssue.SheetCell> found = deviceCells(names, deviceRow, block, ref);
                if (found.isEmpty()) { // no device name over the block: nothing to test there
                    reports.add(blockReport(i, block, rows.get(resultRow), resultRow, Check.skipped(deviceRow + 1, null, null), null));
                    continue;
                }
                List<ToolIssue.SheetCell> invalid = found.stream().filter(cell -> !labels.isDevice(cell.text())).toList();
                var name = invalid.isEmpty() ? found.getFirst() : invalid.getFirst();
                Check firstName = Check.ok(deviceRow + 1, name.ref(), name.text());
                if (!invalid.isEmpty()) {
                    issues.add(ToolIssue.deviceCells(Code.DEVICE_INVALID, sheet, h + 1, labels, invalid));
                    reports.add(blockReport(i, block, rows.get(resultRow), resultRow, Check.ng(firstName, Reason.INVALID, invalid), null));
                    continue;
                }
                if (found.size() > 1) {
                    issues.add(ToolIssue.deviceCells(Code.DEVICE_MANY, sheet, h + 1, labels, found));
                    reports.add(blockReport(i, block, rows.get(resultRow), resultRow, Check.ng(firstName, Reason.MANY, found), null));
                    continue;
                }
                String device = found.getFirst().text();
                Map<String, Integer> cols = block.cols();
                if (cols.size() < SheetLabels.RESULT_FIELDS.size()) {
                    Map<String, List<String>> missing = new LinkedHashMap<>();
                    for (String field : SheetLabels.RESULT_FIELDS) {
                        if (!cols.containsKey(field)) missing.put(field, labels.resultColumns().get(field));
                    }
                    issues.add(ToolIssue.columns(sheet, device, h + 1, missing));
                    reports.add(blockReport(i, block, rows.get(resultRow), resultRow, firstName, null, missing, null));
                    continue;
                }
                Check order = block.order(rows.get(resultRow), resultRow);
                if (order.reason() == Reason.WRONG_ORDER) {
                    issues.add(ToolIssue.order(sheet, device, resultRow + 1, order.cells()));
                }
                if (end == null) {
                    int last = cols.values().stream().mapToInt(Integer::intValue).max().orElse(noCol);
                    end = lastDataRow(rows, lowest, noCol, last);
                }
                Check range = Check.ok(null, start + ":" + end, null);
                if (end < start || end - start + 1 > MAX_ROW_SPAN) {
                    issues.add(ToolIssue.block(Code.INVALID_DETECTED_RANGE, sheet, device));
                    reports.add(blockReport(i, block, rows.get(resultRow), resultRow, firstName, Check.ng(range, Reason.RANGE, null), Map.of(), order));
                    continue;
                }
                reports.add(blockReport(i, block, rows.get(resultRow), resultRow, firstName, range, Map.of(), order));
                out.add(new SheetConfig(sheet, device, start, end, ExcelCells.letter(noCol), manageScope ? ExcelCells.letter(scopeCol) : "",
                        ExcelCells.letter(cols.get("result_col")), ExcelCells.letter(cols.get("test_date_col")),
                        ExcelCells.letter(cols.get("pic_col")), ExcelCells.letter(cols.get("ticket_id_col")),
                        ExcelCells.letter(cols.get("note_col"))));
            }
            report = new SheetReport(sheet, true, testNo, scopeCheck, result, deviceRowCheck, reports, null);
            break; // a sheet has one header
        }
        if (!header && noResults != null) {
            issues.add(noResults);
            report = noResultsReport;
        }
        return new Layout(candidate, out, issues, report, candidate ? null : partialNo);
    }

    /** Leave columns unevaluated when device validation stopped the block. Only an unnamed block is skipped. */
    private static BlockReport blockReport(int index, Block block, List<String> line, int resultRow, @Nullable Check device, @Nullable Check rows) {
        return blockReport(index, block, line, resultRow, device, rows, Map.of(), null);
    }

    private static BlockReport blockReport(int index, Block block, List<String> line, int resultRow, @Nullable Check device,
                                           @Nullable Check rows, Map<String, List<String>> missing, @Nullable Check order) {
        Map<String, Check> cols = new LinkedHashMap<>();
        boolean skipped = device != null && device.state() == SheetReport.State.SKIPPED;
        if (device != null && device.state() != SheetReport.State.NG) {
            for (String field : SheetLabels.RESULT_FIELDS) {
                Integer c = block.cols().get(field);
                if (c == null) {
                    cols.put(field, skipped ? Check.skipped(resultRow + 1, null, null)
                            : Check.missing(resultRow + 1, missing.get(field), List.of()));
                } else {
                    String ref = ExcelCells.letter(c) + (resultRow + 1);
                    cols.put(field, skipped ? Check.skipped(resultRow + 1, ref, line.get(c)) : Check.ok(resultRow + 1, ref, line.get(c)));
                }
            }
        }
        return new BlockReport(index + 1, ExcelCells.letter(block.from()) + (resultRow + 1), ExcelCells.letter(block.to()) + (resultRow + 1),
                device, rows, cols, order);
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

    /**
     * The result row: the first row near the test number row, nearest first, with at least {@link #MIN_RESULT_LABELS} result
     * labels belonging to blocks. Every device's result columns share it.
     */
    private static @Nullable ResultRow resultRow(List<List<String>> rows, int h, int top, int bottom, int first, SheetLabels labels) {
        for (int r : nearest(h, top, bottom)) {
            List<Block> blocks = blocks(rows.get(r), first, labels);
            if (blocks.stream().mapToInt(b -> b.cols().size()).sum() >= MIN_RESULT_LABELS) {
                return new ResultRow(r, blocks);
            }
        }
        return null;
    }

    /**
     * Ignore gaps. A repeated label ends the block and may itself open the next one.
     */
    private static List<Block> blocks(List<String> row, int first, SheetLabels labels) {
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
            if (cols.isEmpty()) {
                if (field.equals("ticket_id_col") || field.equals("note_col")) continue;
                from = c;
            }
            cols.put(field, c);
            to = c;
        }
        if (!cols.isEmpty()) out.add(new Block(cols, from, to));
        return out;
    }

    /**
     * The device row, over the result columns {@code from}..{@code to} only: the row {@link SheetLabels#deviceRowWindow()} rows
     * above the result row when a cell there has a word of Device families; otherwise the nearest row above the result row,
     * up to the first row, with such a cell. -1 when none.
     */
    private static int deviceRow(List<List<String>> names, int resultRow, int from, int to, SheetLabels labels) {
        int set = resultRow - labels.deviceRowWindow();
        if (set >= 0 && hasDevice(names.get(set), from, to, labels)) return set;
        for (int r = resultRow - 1; r >= 0; r--) {
            if (hasDevice(names.get(r), from, to, labels)) return r;
        }
        return -1;
    }

    private static boolean hasDevice(List<String> row, int from, int to, SheetLabels labels) {
        for (int c = from; c <= to && c < row.size(); c++) {
            if (!row.get(c).isEmpty() && labels.isDevice(row.get(c))) return true;
        }
        return false;
    }

    /** The different texts on the device row over a block's result columns, each at its first cell (a merged cell counts once). */
    private static List<ToolIssue.SheetCell> deviceCells(List<List<String>> names, int deviceRow, Block block, DeviceRef ref) {
        Map<String, ToolIssue.SheetCell> out = new LinkedHashMap<>();
        List<String> row = names.get(deviceRow);
        for (int c = block.from(); c <= block.to() && c < row.size(); c++) {
            String v = row.get(c);
            if (!v.isEmpty()) out.putIfAbsent(v, new ToolIssue.SheetCell(ref.at(deviceRow, c), v));
        }
        return List.copyOf(out.values());
    }

    /** For a missing device row: the filled cells over the result columns on the nearest such row above the result row, at most 5. */
    private static List<ToolIssue.SheetCell> cellsAbove(List<List<String>> rows, int resultRow, int from, int to) {
        for (int r = resultRow - 1; r >= 0; r--) {
            List<ToolIssue.SheetCell> cells = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = from; c <= to && c < row.size() && cells.size() < 5; c++) {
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
