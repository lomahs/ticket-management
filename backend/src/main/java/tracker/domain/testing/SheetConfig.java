package tracker.domain.testing;

import java.util.List;

/**
 * One row of a workbook's TOOL_DATA sheet: where one device's results are in one test case sheet. Rows are 1-based and
 * inclusive, as Excel numbers them; columns are letters.
 */
public record SheetConfig(String sheet, String device, int startRow, int endRow, String testNoCol, String scopeCol,
                          String resultCol, String testDateCol, String picCol, String ticketIdCol, String noteCol) {
    /** The TOOL_DATA header, in column order. */
    public static final List<String> COLUMNS = List.of("sheet", "device", "start_row", "end_row", "test_no_col", "scope_col",
            "result_col", "test_date_col", "pic_col", "ticket_id_col", "note_col");

    SheetConfig withScopeCol(String letter) {
        return new SheetConfig(sheet, device, startRow, endRow, testNoCol, letter, resultCol, testDateCol, picCol, ticketIdCol, noteCol);
    }

    /** The value of a TOOL_DATA column. */
    public String get(String column) {
        return switch (column) {
            case "sheet" -> sheet;
            case "device" -> device;
            case "start_row" -> Integer.toString(startRow);
            case "end_row" -> Integer.toString(endRow);
            case "test_no_col" -> testNoCol;
            case "scope_col" -> scopeCol;
            case "result_col" -> resultCol;
            case "test_date_col" -> testDateCol;
            case "pic_col" -> picCol;
            case "ticket_id_col" -> ticketIdCol;
            case "note_col" -> noteCol;
            default -> throw new IllegalArgumentException(column);
        };
    }
}
