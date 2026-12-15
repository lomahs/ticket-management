package tracker.adapters.excel;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;

/**
 * Detects the TOOL_DATA rows of a sheet from its labels, as {@code test-management}'s detection: a header row holds a test
 * number label and, after it, a scope label; the row with the most device cells in the window above it names the devices;
 * each device's five result columns are found on the header row or the row below, between its device cell and the next;
 * data runs from the first numbered row below the header to the last non-blank row. A block missing a column is left out.
 */
final class LayoutDetection {
    private LayoutDetection() {
    }

    /** @param rows the sheet's cells as trimmed text, row by row */
    static List<SheetConfig> detect(String sheet, List<List<String>> rows, SheetLabels labels) {
        List<SheetConfig> out = new ArrayList<>();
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
                } else if (noCol >= 0 && labels.matchesHeader("scope_col", v)) {
                    scopeCol = c;
                    break;
                }
            }
            if (noCol < 0 || scopeCol < 0) continue;
            List<int[]> devices = deviceRow(rows, h, labels);
            if (devices.isEmpty()) continue;
            int width = Math.max(row.size(), h + 1 < rows.size() ? rows.get(h + 1).size() : 0);
            int start = firstDataRow(rows, h, noCol, labels);
            Integer end = null;
            for (int p = 0; p < devices.size(); p++) {
                int deviceCol = devices.get(p)[0];
                int blockEnd = p + 1 < devices.size() ? devices.get(p + 1)[0] : width;
                Map<String, Integer> cols = subColumns(rows, h, deviceCol, blockEnd, labels);
                if (cols.size() < SheetLabels.RESULT_FIELDS.size()) continue;
                if (end == null) {
                    int last = cols.values().stream().mapToInt(Integer::intValue).max().orElse(noCol);
                    end = lastDataRow(rows, h, noCol, last);
                }
                String device = rows.get(devices.get(p)[1]).get(deviceCol);
                out.add(new SheetConfig(sheet, device, start, end, ExcelCells.letter(noCol), ExcelCells.letter(scopeCol),
                        ExcelCells.letter(cols.get("result_col")), ExcelCells.letter(cols.get("test_date_col")),
                        ExcelCells.letter(cols.get("pic_col")), ExcelCells.letter(cols.get("ticket_id_col")),
                        ExcelCells.letter(cols.get("note_col"))));
            }
        }
        return out;
    }

    /** The device cells of the row above the header with the most of them, as {column, row}, left to right. */
    private static List<int[]> deviceRow(List<List<String>> rows, int header, SheetLabels labels) {
        int floor = Math.max(header - labels.deviceRowWindow(), -1);
        List<int[]> best = List.of();
        for (int r = header - 1; r > floor; r--) {
            List<int[]> found = new ArrayList<>();
            List<String> row = rows.get(r);
            for (int c = 0; c < row.size(); c++) {
                if (!row.get(c).isEmpty() && labels.isDevice(row.get(c))) {
                    found.add(new int[] {c, r});
                }
            }
            if (found.size() > best.size()) best = found;
        }
        return best;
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
