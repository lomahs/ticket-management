package tracker.adapters.excel;

import static tracker.adapters.excel.LayoutDetection.MAX_ROW_SPAN;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Predicate;

import org.apache.poi.ss.SpreadsheetVersion;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Component;

import tracker.application.ports.TestWorkbooks;
import tracker.domain.testing.TestingConfig;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetReport;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.TestCase;
import tracker.domain.testing.ToolDataDiff;
import tracker.domain.testing.ToolIssue;
import tracker.domain.testing.ToolIssue.Code;

/**
 * The test case files with Apache POI, as {@code test-management} read and wrote them. Reads open the file read-only; writes
 * load it, change TOOL_DATA or the result cells only, save to a temp file beside it and move that over the file.
 */
@Component
public class PoiTestWorkbooks implements TestWorkbooks {
    public static final String TOOL_DATA = "TOOL_DATA";

    @Override
    public Read read(Path file, boolean manageScope) {
        return withWorkbook(file, wb -> {
            Sheet tool = toolSheet(wb);
            if (tool == null) {
                return new Read(false, List.of(), List.of());
            }
            List<SheetConfig> blocks = toolData(tool, manageScope);
            List<TestCase> cases = new ArrayList<>();
            record Identity(String sheet, String device, int row) {}
            Set<Identity> seen = new HashSet<>();
            for (SheetConfig b : blocks) {
                Sheet sheet = wb.getSheet(b.sheet());
                if (sheet == null) {
                    return new Read(true, blocks, List.of(), "Sheet " + b.sheet() + " is missing. Run Check TOOL_DATA, then Update.");
                }
                for (TestCase tc : cases(sheet, b, manageScope)) {
                    if (!seen.add(new Identity(sheet.getSheetName(), b.device(), tc.row()))) {
                        return new Read(true, blocks, List.of(), "Duplicate case on " + b.sheet() + " · " + b.device()
                                + " · row " + tc.row() + ". Run Check TOOL_DATA and remove the duplicate mapping.");
                    }
                    cases.add(tc);
                }
            }
            return new Read(true, blocks, cases);
        });
    }

    @Override
    public Detection toolData(Path file, SheetLabels labels, Operation operation, boolean manageScope, boolean force) {
        if (operation == Operation.CHECK) {
            return withWorkbook(file, wb -> detect(wb, labels, operation, manageScope));
        }
        return rewrite(file, wb -> {
            Detection report = detect(wb, labels, operation, manageScope);
            if (report.needsWrite(operation, force)) writeToolData(wb, report.blocks());
            return report;
        }, report -> report.needsWrite(operation, force));
    }

    private static Detection detect(Workbook wb, SheetLabels labels, Operation operation, boolean manageScope) {
        Sheet tool = toolSheet(wb);
        if (operation == Operation.CREATE && tool != null) {
            return Detection.failed(ToolIssue.failure(Code.TOOL_DATA_EXISTS, null));
        }
        if (operation != Operation.CREATE && tool == null) {
            return Detection.failed(ToolIssue.failure(Code.TOOL_DATA_MISSING, null));
        }
        List<SheetConfig> existing;
        try {
            existing = tool == null ? List.of() : toolData(tool, manageScope);
        } catch (IllegalArgumentException e) {
            return Detection.failed(ToolIssue.failure(Code.TOOL_DATA_INVALID, e.getMessage()));
        }
        List<SheetConfig> blocks = new ArrayList<>();
        List<ToolIssue> storedDuplicates = ToolDataDiff.duplicates(existing);
        List<ToolIssue> issues = new ArrayList<>(storedDuplicates);
        Set<String> sheets = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        List<String> order = new ArrayList<>();
        Map<String, SheetReport> reports = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        boolean candidate = false;
        for (Sheet sheet : wb) {
            String name = sheet.getSheetName();
            if (TOOL_DATA.equalsIgnoreCase(name.strip())) continue;
            sheets.add(name);
            order.add(name);
            List<List<String>> cells = grid(sheet);
            var layout = layout(sheet, cells, labels, manageScope);
            if (layout.report() != null) reports.put(name, layout.report());
            candidate |= layout.candidate();
            if (!layout.candidate() && existing.stream().anyMatch(b -> b.sheet().equalsIgnoreCase(name))) {
                ToolIssue header = ToolIssue.header(name, labels, manageScope);
                issues.add(header);
                reports.put(name, layout.missingHeader(header, labels));
            }
            issues.addAll(layout.issues());
            blocks.addAll(layout.blocks());
        }
        if (!candidate && issues.isEmpty()) issues.add(ToolIssue.header(null, labels, manageScope));
        List<ToolIssue> detectedDuplicates = ToolDataDiff.duplicates(blocks);
        issues.addAll(detectedDuplicates);
        if (!manageScope && tool != null) blocks = ToolDataDiff.retainScopeColumns(existing, blocks);
        List<ToolIssue> differences = tool != null && (issues.isEmpty() || Detection.onlyWrongOrder(issues))
                ? ToolDataDiff.diff(existing, blocks, sheets) : List.of();
        return new Detection(blocks, issues, differences, SheetReport.failing(order, reports, storedDuplicates, detectedDuplicates, differences));
    }

    private static void writeToolData(Workbook wb, List<SheetConfig> blocks) {
        int at = wb.getSheetIndex(TOOL_DATA);
        if (at < 0) {
            Sheet existing = toolSheet(wb);
            at = existing == null ? -1 : wb.getSheetIndex(existing);
        }
        if (at >= 0) {
            wb.removeSheetAt(at);
        }
        Sheet sheet = wb.createSheet(TOOL_DATA);
        Row head = sheet.createRow(0);
        for (int c = 0; c < SheetConfig.COLUMNS.size(); c++) {
            head.createCell(c).setCellValue(SheetConfig.COLUMNS.get(c));
        }
        for (int r = 0; r < blocks.size(); r++) {
            Row row = sheet.createRow(r + 1);
            SheetConfig b = blocks.get(r);
            for (int c = 0; c < SheetConfig.COLUMNS.size(); c++) {
                String col = SheetConfig.COLUMNS.get(c);
                Cell cell = row.createCell(c);
                if (col.equals("start_row") || col.equals("end_row")) {
                    cell.setCellValue(Integer.parseInt(b.get(col)));
                } else {
                    cell.setCellValue(b.get(col));
                }
            }
        }
    }

    private static final String CHANGED = "The workbook, configuration or kept statuses changed. Preview Clear results again.";

    /** Include the complete workbook, even cells outside the displayed counts. */
    private static String clearToken(Path file, TestingConfig config, Set<String> keep) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (String part : List.of(file.toString(), config.statuses().json(), config.labels().json(),
                    config.devices().json(), config.scopes().json(), Boolean.toString(config.manageScope()))) {
                digest.update(part.getBytes(StandardCharsets.UTF_8));
                digest.update((byte) 0);
            }
            for (String key : new TreeSet<>(keep)) {
                digest.update(key.getBytes(StandardCharsets.UTF_8));
                digest.update((byte) 0);
            }
            try (InputStream in = new DigestInputStream(Files.newInputStream(file), digest)) {
                in.transferTo(OutputStream.nullOutputStream());
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (IOException | NoSuchAlgorithmException e) {
            throw failed(file, e);
        }
    }

    private static void verifyClear(Path file, TestingConfig config, Set<String> keep, String token) {
        if (!clearToken(file, config, keep).equals(token)) throw new Failed(file.getFileName() + ": " + CHANGED);
    }

    @Override
    public ClearPlan planClear(Path file, TestingConfig config, Set<String> keep) {
        String token = clearToken(file, config, keep);
        ClearPlan plan = withWorkbook(file, wb -> plan(wb, config, keep, token).plan());
        verifyClear(file, config, keep, token);
        return plan;
    }

    @Override
    public ClearPlan applyClear(Path file, TestingConfig config, Set<String> keep, String token) {
        requireClosed(file);
        Runnable verify = () -> verifyClear(file, config, keep, token);
        verify.run();
        return rewrite(file, wb -> {
            Planned planned = plan(wb, config, keep, token);
            for (Clearing c : planned.rows()) {
                Sheet sheet = wb.getSheet(c.block().sheet());
                Row row = sheet.getRow(c.row() - 1);
                if (row == null) continue;
                for (String letter : List.of(c.block().resultCol(), c.block().testDateCol(), c.block().picCol(),
                        c.block().ticketIdCol(), c.block().noteCol())) {
                    int col = ExcelCells.column(letter);
                    Cell cell = row.getCell(col);
                    if (cell != null && !insideMerge(sheet, c.row() - 1, col)) {
                        cell.setBlank();
                    }
                }
            }
            return planned.plan();
        }, result -> result.rows() > 0, verify);
    }

    private record Clearing(SheetConfig block, int row) {
    }

    private record Planned(ClearPlan plan, List<Clearing> rows) {
    }

    private static IllegalArgumentException mappingError(SheetConfig b, String reason) {
        return new IllegalArgumentException(b.sheet() + " · " + b.device() + ": " + reason
                + ". Run Check TOOL_DATA before clearing results.");
    }

    /** Check the actual mapped cells even if an unrelated block prevents a complete Check report. */
    private static void verifyColumns(Sheet sheet, SheetConfig block, LayoutDetection.Layout layout, TestingConfig config) {
        var report = layout.report();
        if (report == null || report.testNo() == null || report.result() == null || report.result().row() == null) {
            throw mappingError(block, "Test case header missing");
        }
        if (!report.testNo().ref().equals(block.testNoCol() + report.testNo().row())) {
            throw mappingError(block, "Test No. column changed");
        }
        if (config.manageScope() && (report.scope() == null || !report.scope().ref().equals(block.scopeCol() + report.scope().row()))) {
            throw mappingError(block, "Scope column changed");
        }
        int lowest = Math.max(report.testNo().row(), report.result().row());
        if (config.manageScope()) lowest = Math.max(lowest, report.scope().row());
        if (block.startRow() <= lowest) {
            throw mappingError(block, "Test cases must start below header row " + lowest);
        }
        Row header = sheet.getRow(report.result().row() - 1);
        for (String field : SheetLabels.RESULT_FIELDS) {
            String letter = block.get(field);
            if (!config.labels().matchesResultColumn(field, ExcelCells.text(header, ExcelCells.column(letter)))) {
                throw mappingError(block, field + " does not match " + letter + report.result().row());
            }
        }
        for (SheetConfig detected : layout.blocks()) {
            if (!detected.device().equals(block.device())) continue;
            for (String field : SheetLabels.RESULT_FIELDS) {
                if (!block.get(field).equals(detected.get(field))) {
                    throw mappingError(block, field + " mapped to " + block.get(field) + ", found " + detected.get(field));
                }
            }
        }
    }

    /** The sheet's layout, device names read across merged cells: Create, Check, Update and Clear see the same blocks. */
    private static LayoutDetection.Layout layout(Sheet sheet, List<List<String>> cells, SheetLabels labels, boolean manageScope) {
        var merges = sheet.getMergedRegions();
        return LayoutDetection.detect(sheet.getSheetName(), cells, spread(merges, cells), labels, manageScope, (row, col) -> {
            for (var m : merges) {
                if (m.isInRange(row, col) && (col >= cells.get(row).size() || cells.get(row).get(col).isEmpty())) {
                    return ExcelCells.letter(m.getFirstColumn()) + (m.getFirstRow() + 1);
                }
            }
            return ExcelCells.letter(col) + (row + 1);
        });
    }

    private Planned plan(Workbook wb, TestingConfig config, Set<String> keep, String token) {
        boolean manageScope = config.manageScope();
        var statuses = config.statuses();
        Sheet tool = toolSheet(wb);
        if (tool == null) {
            throw new IllegalArgumentException("Sheet '" + TOOL_DATA + "' not found");
        }
        Map<List<String>, Integer> counts = new LinkedHashMap<>();
        List<Clearing> rows = new ArrayList<>();
        Map<Sheet, LayoutDetection.Layout> layouts = new LinkedHashMap<>();
        for (SheetConfig b : toolData(tool, manageScope)) {
            Sheet sheet = wb.getSheet(b.sheet());
            if (sheet == null) throw mappingError(b, "Sheet missing");
            var layout = layouts.computeIfAbsent(sheet, s -> layout(s, grid(s), config.labels(), manageScope));
            verifyColumns(sheet, b, layout, config);
            int no = ExcelCells.column(b.testNoCol());
            int scope = ExcelCells.column(b.scopeCol());
            for (int r = b.startRow(); r <= b.endRow(); r++) {
                Row row = sheet.getRow(r - 1);
                if (!isCase(manageScope, ExcelCells.text(row, scope), ExcelCells.text(row, no))) continue;
                String result = ExcelCells.text(row, ExcelCells.column(b.resultCol()));
                String pic = ExcelCells.text(row, ExcelCells.column(b.picCol()));
                boolean blank = result.isEmpty() && pic.isEmpty()
                        && ExcelCells.text(row, ExcelCells.column(b.testDateCol())).isEmpty()
                        && ExcelCells.text(row, ExcelCells.column(b.ticketIdCol())).isEmpty()
                        && ExcelCells.text(row, ExcelCells.column(b.noteCol())).isEmpty();
                String key = statuses.classify(result, pic);
                // Every Cancel row, OOS included, is left as it is (2026-12-20: "Giữ nguyên cả dòng").
                if (blank || statuses.cancel(key) || keep.contains(key)) continue;
                rows.add(new Clearing(b, r));
                counts.merge(List.of(b.sheet(), b.device()), 1, Integer::sum);
            }
        }
        List<ClearBlock> blocks = new ArrayList<>();
        counts.forEach((k, n) -> blocks.add(new ClearBlock(k.get(0), k.get(1), n)));
        return new Planned(new ClearPlan(blocks, token), rows);
    }

    private static boolean insideMerge(Sheet sheet, int row, int col) {
        for (CellRangeAddress m : sheet.getMergedRegions()) {
            if (m.isInRange(row, col) && (m.getFirstRow() != row || m.getFirstColumn() != col)) {
                return true;
            }
        }
        return false;
    }

    private static Sheet toolSheet(Workbook wb) {
        for (Sheet s : wb) {
            if (TOOL_DATA.equalsIgnoreCase(s.getSheetName().strip())) {
                return s;
            }
        }
        return null;
    }

    /** The TOOL_DATA rows: headers case-insensitive, rows without a sheet skipped, every number and letter checked. */
    private static List<SheetConfig> toolData(Sheet tool, boolean manageScope) {
        Row head = tool.getRow(tool.getFirstRowNum());
        Map<String, Integer> at = new LinkedHashMap<>();
        if (head != null) {
            for (Cell c : head) {
                at.putIfAbsent(ExcelCells.text(c).toLowerCase(), c.getColumnIndex());
            }
        }
        for (String col : SheetConfig.COLUMNS) {
            if (!manageScope && col.equals("scope_col")) continue;
            if (!at.containsKey(col)) {
                throw new IllegalArgumentException("Missing column '" + col + "' in " + TOOL_DATA);
            }
        }
        List<SheetConfig> out = new ArrayList<>();
        for (int r = tool.getFirstRowNum() + 1; r <= tool.getLastRowNum(); r++) {
            Row row = tool.getRow(r);
            String sheet = ExcelCells.text(row, at.get("sheet"));
            if (sheet.isEmpty()) continue;
            int excelRow = r + 1;
            int start = number(row, at.get("start_row"), "start_row", excelRow);
            int end = number(row, at.get("end_row"), "end_row", excelRow);
            if (end < start) {
                throw new IllegalArgumentException(TOOL_DATA + " row " + excelRow + ": 'end_row' (" + end + ") is before 'start_row' ("
                        + start + ")");
            }
            if (end - start + 1 > MAX_ROW_SPAN) {
                throw new IllegalArgumentException(TOOL_DATA + " row " + excelRow + ": rows " + start + "-" + end + " span more than "
                        + MAX_ROW_SPAN + " rows");
            }
            out.add(new SheetConfig(sheet, ExcelCells.text(row, at.get("device")), start, end,
                    letter(row, at.get("test_no_col"), "test_no_col", excelRow), scopeColumn(row, at, excelRow, manageScope),
                    letter(row, at.get("result_col"), "result_col", excelRow),
                    letter(row, at.get("test_date_col"), "test_date_col", excelRow), letter(row, at.get("pic_col"), "pic_col", excelRow),
                    letter(row, at.get("ticket_id_col"), "ticket_id_col", excelRow),
                    letter(row, at.get("note_col"), "note_col", excelRow)));
        }
        return out;
    }

    /** A blank mapping from Create with Scope off can be repaired by Check and Update after switching it back on. */
    private static String scopeColumn(Row row, Map<String, Integer> at, int excelRow, boolean manageScope) {
        int col = at.getOrDefault("scope_col", -1);
        String value = ExcelCells.text(row, col).toUpperCase(java.util.Locale.ROOT);
        if (value.isEmpty()) return "";
        if (manageScope) return letter(row, col, "scope_col", excelRow);
        int index = ExcelCells.column(value);
        return index >= 0 && index < SpreadsheetVersion.EXCEL2007.getMaxColumns() ? value : "";
    }

    private static int number(Row row, int col, String name, int excelRow) {
        String text = ExcelCells.text(row, col);
        if (text.isEmpty()) {
            throw new IllegalArgumentException(TOOL_DATA + " row " + excelRow + ": '" + name + "' is empty");
        }
        try {
            int value = new BigDecimal(text).intValueExact();
            if (value >= 1 && value <= SpreadsheetVersion.EXCEL2007.getMaxRows()) return value;
        } catch (NumberFormatException | ArithmeticException ignored) {
            // Report the original value, including any fractional digits.
        }
        throw new IllegalArgumentException(TOOL_DATA + " row " + excelRow + ": '" + name
                + "' must be a whole row from 1 to 1048576, got '" + text + "'");
    }

    private static String letter(Row row, int col, String name, int excelRow) {
        String text = ExcelCells.text(row, col).toUpperCase(java.util.Locale.ROOT);
        if (text.isEmpty()) {
            throw new IllegalArgumentException(TOOL_DATA + " row " + excelRow + ": '" + name + "' is empty");
        }
        int index = ExcelCells.column(text);
        if (index < 0 || index >= SpreadsheetVersion.EXCEL2007.getMaxColumns()) {
            throw new IllegalArgumentException(TOOL_DATA + " row " + excelRow + ": '" + name + "' must be a column from A to XFD, got '" + text + "'");
        }
        return text;
    }

    private static boolean isCase(boolean manageScope, String scope, String caseNo) {
        return manageScope ? !scope.isEmpty() : !caseNo.isEmpty();
    }

    /** The cases of one block: require Scope when managed, otherwise require No. and retain any mapped Scope. */
    private static List<TestCase> cases(Sheet sheet, SheetConfig b, boolean manageScope) {
        int no = ExcelCells.column(b.testNoCol());
        int scope = ExcelCells.column(b.scopeCol());
        int result = ExcelCells.column(b.resultCol());
        int date = ExcelCells.column(b.testDateCol());
        int pic = ExcelCells.column(b.picCol());
        int ticket = ExcelCells.column(b.ticketIdCol());
        int note = ExcelCells.column(b.noteCol());
        List<TestCase> out = new ArrayList<>();
        int last = Math.min(b.endRow(), sheet.getLastRowNum() + 1);
        for (int r = b.startRow(); r <= last; r++) {
            Row row = sheet.getRow(r - 1);
            String s = ExcelCells.text(row, scope);
            String caseNo = ExcelCells.text(row, no);
            if (!isCase(manageScope, s, caseNo)) continue;
            out.add(new TestCase(b.sheet(), b.device(), r, caseNo, s, ExcelCells.text(row, result),
                    ExcelCells.date(row, date), ExcelCells.text(row, pic), ExcelCells.text(row, ticket), ExcelCells.text(row, note)));
        }
        return out;
    }

    /** A sheet as rows of trimmed text, up to its last row; a row as wide as its last cell. */
    private static List<List<String>> grid(Sheet sheet) {
        List<List<String>> rows = new ArrayList<>();
        for (int r = 0; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r);
            List<String> cells = new ArrayList<>();
            if (row != null && row.getLastCellNum() > 0) {
                for (int c = 0; c < row.getLastCellNum(); c++) {
                    cells.add(ExcelCells.text(row.getCell(c)));
                }
            }
            rows.add(cells);
        }
        return rows;
    }

    /** The cells with each merged cell's text copied into every cell it covers. */
    private static List<List<String>> spread(List<CellRangeAddress> merges, List<List<String>> rows) {
        if (merges.isEmpty()) return rows;
        List<List<String>> out = new ArrayList<>();
        for (List<String> row : rows) out.add(new ArrayList<>(row));
        for (CellRangeAddress m : merges) {
            if (m.getFirstRow() >= out.size()) continue;
            List<String> top = out.get(m.getFirstRow());
            String v = m.getFirstColumn() < top.size() ? top.get(m.getFirstColumn()) : "";
            if (v.isEmpty()) continue;
            for (int r = m.getFirstRow(); r <= m.getLastRow() && r < out.size(); r++) {
                List<String> row = out.get(r);
                while (row.size() <= m.getLastColumn()) row.add("");
                for (int c = m.getFirstColumn(); c <= m.getLastColumn(); c++) {
                    if (row.get(c).isEmpty()) row.set(c, v);
                }
            }
        }
        return out;
    }

    private interface WorkbookFn<T> {
        T apply(Workbook wb) throws Exception;
    }

    private static <T> T withWorkbook(Path file, WorkbookFn<T> fn) {
        try (Workbook wb = WorkbookFactory.create(file.toFile(), null, true)) {
            return fn.apply(wb);
        } catch (Failed e) {
            throw e;
        } catch (Exception e) {
            throw failed(file, e);
        }
    }

    private static void requireClosed(Path file) {
        if (Files.exists(file.resolveSibling("~$" + file.getFileName()))) {
            throw new Failed(file.getFileName() + " is open in Excel: close it, then apply again");
        }
    }

    /** Loads the file, changes it, saves to a temp file beside it, then moves that over the file. */
    private static <T> T rewrite(Path file, WorkbookFn<T> change, Predicate<T> save) {
        return rewrite(file, change, save, () -> {});
    }

    private static <T> T rewrite(Path file, WorkbookFn<T> change, Predicate<T> save, Runnable beforeReplace) {
        Path real;
        try {
            real = file.toRealPath();
        } catch (IOException e) {
            throw failed(file, e);
        }
        // Count waiters as well as the writer so a new arrival cannot split a queue across two locks.
        WriteLock lock;
        synchronized (WRITERS) {
            lock = WRITERS.computeIfAbsent(real, ignored -> new WriteLock());
            lock.users++;
        }
        try {
            synchronized (lock) {
                return rewriteLocked(real, change, save, beforeReplace);
            }
        } finally {
            synchronized (WRITERS) {
                if (--lock.users == 0) WRITERS.remove(real);
            }
        }
    }

    private static final Map<Path, WriteLock> WRITERS = new HashMap<>();
    private static final class WriteLock {
        int users;
    }

    private static <T> T rewriteLocked(Path file, WorkbookFn<T> change, Predicate<T> save, Runnable beforeReplace) {
        Path tmp = null;
        T result;
        try {
            XSSFWorkbook wb;
            try (InputStream in = Files.newInputStream(file)) {
                wb = new XSSFWorkbook(in);
            }
            try (wb) {
                result = change.apply(wb);
                if (!save.test(result)) return result;
                requireClosed(file);
                tmp = Files.createTempFile(file.toAbsolutePath().getParent(), ".tt-", ".xlsx");
                try (OutputStream out = Files.newOutputStream(tmp)) {
                    wb.write(out);
                }
            }
            beforeReplace.run();
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            tmp = null;
            return result;
        } catch (Failed e) {
            throw e;
        } catch (Exception e) {
            throw failed(file, e);
        } finally {
            if (tmp != null) {
                try {
                    Files.deleteIfExists(tmp);
                } catch (IOException ignored) {
                    // the temp file is left beside the workbook; the next write replaces nothing of it
                }
            }
        }
    }

    private static Failed failed(Path file, Exception e) {
        String why = e.getMessage() == null || e.getMessage().isBlank() ? e.getClass().getSimpleName() : e.getMessage();
        return new Failed(file.getFileName() + ": " + why);
    }
}
