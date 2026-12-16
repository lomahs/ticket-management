package tracker;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/**
 * Builds small test case workbooks in a temp folder. A sheet is a grid of cells: {@code null} leaves a cell blank,
 * a {@link LocalDate} becomes a real Excel date, anything else is written as text.
 */
public final class TestWorkbookFiles {
    private final Map<String, List<List<Object>>> sheets = new LinkedHashMap<>();
    private final Map<String, List<String>> merges = new LinkedHashMap<>();

    public static TestWorkbookFiles workbook() {
        return new TestWorkbookFiles();
    }

    public TestWorkbookFiles sheet(String name, List<List<Object>> rows) {
        sheets.put(name, rows);
        return this;
    }

    /** Merges cells of a sheet, e.g. {@code "A2:A3"}: as in Excel, only the top-left cell keeps its value. */
    public TestWorkbookFiles merge(String sheet, String range) {
        merges.computeIfAbsent(sheet, k -> new ArrayList<>()).add(range);
        return this;
    }

    /** A TOOL_DATA sheet with the standard header and one row per block: sheet, device, start, end, 7 column letters. */
    public TestWorkbookFiles toolData(List<List<Object>> blocks) {
        List<List<Object>> rows = new ArrayList<>();
        rows.add(List.of("sheet", "device", "start_row", "end_row", "test_no_col", "scope_col", "result_col",
                "test_date_col", "pic_col", "ticket_id_col", "note_col"));
        rows.addAll(blocks);
        return sheet("TOOL_DATA", rows);
    }

    public Path write(Path folder, String fileName) {
        Path file = folder.resolve(fileName);
        try (XSSFWorkbook wb = new XSSFWorkbook(); OutputStream out = Files.newOutputStream(file)) {
            CellStyle date = wb.createCellStyle();
            date.setDataFormat(wb.getCreationHelper().createDataFormat().getFormat("yyyy-mm-dd"));
            sheets.forEach((name, rows) -> {
                Sheet sheet = wb.createSheet(name);
                for (int r = 0; r < rows.size(); r++) {
                    Row row = sheet.createRow(r);
                    List<Object> cells = rows.get(r);
                    for (int c = 0; c < cells.size(); c++) {
                        Object value = cells.get(c);
                        if (value == null) continue;
                        Cell cell = row.createCell(c);
                        if (value instanceof LocalDate d) {
                            cell.setCellValue(d);
                            cell.setCellStyle(date);
                        } else if (value instanceof Number n) {
                            cell.setCellValue(n.doubleValue());
                        } else {
                            cell.setCellValue(value.toString());
                        }
                    }
                }
                for (String range : merges.getOrDefault(name, List.of())) {
                    sheet.addMergedRegion(CellRangeAddress.valueOf(range));
                }
            });
            wb.write(out);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return file;
    }

    /** A row of cells; {@code null} entries stay blank. */
    public static List<Object> row(Object... cells) {
        List<Object> out = new ArrayList<>(cells.length);
        for (Object c : cells) out.add(c);
        return out;
    }

    /**
     * A two-device sheet laid out like the real samples: a device row, a header row (No. / 担当者 / 結果 …), and
     * {@code cases} rows of results; each case row is {no, scope, [iPhone result, date, pic, ticket, note], [iPad …]}.
     * Columns: A No., B 担当者, C–G iPhone, H–L iPad. The header is on row 2, data from row 3.
     */
    public static List<List<Object>> twoDeviceSheet(List<List<Object>> cases) {
        List<List<Object>> rows = new ArrayList<>();
        rows.add(row(null, null, "iPhone", null, null, null, null, "iPad"));
        rows.add(row("No.", "担当者", "結果", "確認日", "確認者", "チケット", "備考", "結果", "確認日", "確認者", "チケット", "備考"));
        rows.addAll(cases);
        return rows;
    }
}
