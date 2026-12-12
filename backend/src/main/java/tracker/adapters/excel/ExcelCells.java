package tracker.adapters.excel;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.util.CellReference;

/** Cell values as the test case files are read: trimmed text, whole numbers without ".0", dates as ISO. */
final class ExcelCells {
    private static final Pattern TEXT_DATE = Pattern.compile(
            "^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})(?:[ T]\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?)?$");
    /** Excel's last serial day (9999-12-31): a larger number in a date column is not a date. */
    private static final double MAX_SERIAL = 2958465;

    private ExcelCells() {
    }

    /** Column letter → 0-based index; -1 when it is not a letter. */
    static int column(String letter) {
        if (letter == null || !letter.matches("[A-Za-z]{1,3}")) {
            return -1;
        }
        return CellReference.convertColStringToIndex(letter.toUpperCase());
    }

    static String letter(int index) {
        return CellReference.convertNumToColString(index);
    }

    /** The text of a cell: trimmed (ideographic space too), "" when blank. A formula gives its cached value. */
    static String text(@Nullable Cell cell) {
        if (cell == null) {
            return "";
        }
        CellType type = cell.getCellType() == CellType.FORMULA ? cell.getCachedFormulaResultType() : cell.getCellType();
        String raw = switch (type) {
            case STRING -> cell.getStringCellValue();
            case NUMERIC -> DateUtil.isCellDateFormatted(cell) ? iso(cell.getLocalDateTimeCellValue()) : number(cell.getNumericCellValue());
            case BOOLEAN -> cell.getBooleanCellValue() ? "TRUE" : "FALSE";
            default -> "";
        };
        return strip(raw);
    }

    static String text(@Nullable Row row, int column) {
        return row == null || column < 0 ? "" : text(row.getCell(column));
    }

    /** A Test Date cell as ISO {@code yyyy-MM-dd}: an Excel date, a serial number, or text like 2026/10/07; else null. */
    static @Nullable String date(@Nullable Row row, int column) {
        Cell cell = row == null || column < 0 ? null : row.getCell(column);
        if (cell == null) {
            return null;
        }
        CellType type = cell.getCellType() == CellType.FORMULA ? cell.getCachedFormulaResultType() : cell.getCellType();
        if (type == CellType.NUMERIC) {
            double v = cell.getNumericCellValue();
            if (v < 1 || v > MAX_SERIAL) {
                return null;
            }
            boolean date1904 = cell.getSheet().getWorkbook() instanceof org.apache.poi.xssf.usermodel.XSSFWorkbook wb && wb.isDate1904();
            return plausible(iso(DateUtil.getLocalDateTime(v, date1904)));
        }
        return plausible(isoText(text(cell)));
    }

    /** A test date from 2000 to 2099; anything else is a typo (a bare day number, a mistyped year), so no date. */
    private static @Nullable String plausible(@Nullable String iso) {
        return iso != null && iso.compareTo("2000-01-01") >= 0 && iso.compareTo("2100-01-01") < 0 ? iso : null;
    }

    static @Nullable String isoText(String text) {
        Matcher m = TEXT_DATE.matcher(text);
        if (!m.matches()) {
            return null;
        }
        try {
            return LocalDate.of(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3))).toString();
        } catch (RuntimeException e) {
            return null;
        }
    }

    static String strip(String s) {
        return s.replace('　', ' ').strip();
    }

    private static String iso(LocalDateTime t) {
        return t.toLocalDate().toString();
    }

    private static String number(double v) {
        if (v == Math.rint(v) && Math.abs(v) < 1e15) {
            return Long.toString((long) v);
        }
        return BigDecimal.valueOf(v).stripTrailingZeros().toPlainString();
    }
}
