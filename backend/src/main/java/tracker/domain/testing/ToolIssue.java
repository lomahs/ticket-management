package tracker.domain.testing;

import java.util.List;
import java.util.Map;

import org.jspecify.annotations.Nullable;

/** Only the context needed to explain a failure. Row numbers are one-based. */
public record ToolIssue(Code code, @Nullable String sheet, @Nullable String device, @Nullable Integer headerRow,
                        @Nullable Integer scanLimit, @Nullable Map<String, List<String>> labels,
                        @Nullable List<String> keywords, @Nullable String field, @Nullable String toolValue,
                        @Nullable String sheetValue, @Nullable String message, @Nullable List<SheetCell> cells) {
    /** A filled cell of the sheet, by its reference (e.g. {@code H5}) and text. */
    public record SheetCell(String ref, String text) {
    }

    public enum Code {
        NO_TEST_SHEET, HEADER_NOT_FOUND, DEVICE_MISSING, DEVICE_INVALID, DEVICE_MANY, RESULT_COLUMNS_MISSING, RESULT_COLUMNS_ORDER,
        DUPLICATE_BLOCK, INVALID_DETECTED_RANGE,
        BLOCK_ADDED, SHEET_REMOVED, BLOCK_REMOVED, FIELD_CHANGED, TOOL_DATA_INVALID, FILE_ERROR,
        REREAD_FAILED, TOOL_DATA_EXISTS, TOOL_DATA_MISSING
    }

    public static ToolIssue failure(Code code, @Nullable String message) {
        return new ToolIssue(code, null, null, null, null, null, null, null, null, null, message, null);
    }

    public static ToolIssue header(@Nullable String sheet, SheetLabels labels, boolean manageScope) {
        var required = manageScope ? labels.header() : Map.of("test_no_col", labels.header().get("test_no_col"));
        return new ToolIssue(sheet == null ? Code.NO_TEST_SHEET : Code.HEADER_NOT_FOUND, sheet, null, null,
                labels.maxHeaderScanRows(), required, null, null, null, null, null, null);
    }

    /** No device row above a header: {@code cells} are the filled cells over the result columns nearest above it. */
    public static ToolIssue deviceMissing(String sheet, int row, SheetLabels labels, List<SheetCell> cells) {
        return deviceCells(Code.DEVICE_MISSING, sheet, row, labels, cells);
    }

    /** On the device row, over one block: {@link Code#DEVICE_INVALID} a text no family word matches, {@link Code#DEVICE_MANY} two names. */
    public static ToolIssue deviceCells(Code code, String sheet, int row, SheetLabels labels, List<SheetCell> cells) {
        return new ToolIssue(code, sheet, null, row, labels.deviceRowWindow(), null,
                labels.deviceKeywords(), null, null, null, null, List.copyOf(cells));
    }

    public static ToolIssue columns(String sheet, @Nullable String device, int row, Map<String, List<String>> missing) {
        return new ToolIssue(Code.RESULT_COLUMNS_MISSING, sheet, device, row, null, missing, null, null, null, null, null, null);
    }

    public static ToolIssue order(String sheet, String device, int row, List<SheetCell> cells) {
        return new ToolIssue(Code.RESULT_COLUMNS_ORDER, sheet, device, row, null, null, null, null, null, null, null, cells);
    }

    public static ToolIssue block(Code code, String sheet, @Nullable String device) {
        return new ToolIssue(code, sheet, device, null, null, null, null, null, null, null, null, null);
    }

    public static ToolIssue changed(SheetConfig stored, SheetConfig detected, String field) {
        return new ToolIssue(Code.FIELD_CHANGED, stored.sheet(), stored.device(), null, null, null, null,
                field, stored.get(field), detected.get(field), null, null);
    }
}
