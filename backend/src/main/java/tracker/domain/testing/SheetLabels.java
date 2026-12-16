package tracker.domain.testing;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.domain.RuleError;

/**
 * The labels that locate a sheet's columns (config {@code sheet_labels}), as in {@code test-management}: {@code header} labels
 * match a whole cell (case-insensitive), {@code result_columns} labels its start. Device names are found by the words of the
 * device families ({@code device_groups}); a {@code device_keywords} field of an older config is ignored.
 */
public final class SheetLabels {
    public static final List<String> HEADER_FIELDS = List.of("test_no_col", "scope_col");
    public static final List<String> RESULT_FIELDS = List.of("result_col", "test_date_col", "pic_col", "ticket_id_col", "note_col");

    private final int maxHeaderScanRows;
    private final int deviceRowWindow;
    private final DeviceFamilies devices;
    private final Map<String, List<String>> header;
    private final Map<String, List<String>> resultColumns;
    private final String json;

    private SheetLabels(int maxHeaderScanRows, int deviceRowWindow, DeviceFamilies devices, Map<String, List<String>> header,
                        Map<String, List<String>> resultColumns, String json) {
        this.maxHeaderScanRows = maxHeaderScanRows;
        this.deviceRowWindow = deviceRowWindow;
        this.devices = devices;
        this.header = header;
        this.resultColumns = resultColumns;
        this.json = json;
    }

    public static SheetLabels parse(String json) {
        String src = "sheet_labels";
        JsonNode root = Json.object(json, src);
        Map<String, List<String>> header = section(root, "header", HEADER_FIELDS, src);
        Map<String, List<String>> results = section(root, "result_columns", RESULT_FIELDS, src);
        return new SheetLabels(positive(root, "max_header_scan_rows", src), positive(root, "device_row_window", src),
                DeviceFamilies.parse(TestingConfig.defaultJson(TestingConfig.DEVICE_GROUPS)), header, results, json);
    }

    /** These labels with the device families whose words find the device names. */
    public SheetLabels withDevices(DeviceFamilies families) {
        return new SheetLabels(maxHeaderScanRows, deviceRowWindow, families, header, resultColumns, json);
    }

    private static Map<String, List<String>> section(JsonNode root, String name, List<String> fields, String src) {
        JsonNode s = root.get(name);
        if (s == null || !s.isObject()) {
            throw new RuleError(src + ": '" + name + "' must be an object");
        }
        Set<String> given = new java.util.TreeSet<>();
        s.fieldNames().forEachRemaining(given::add);
        for (String f : given) {
            if (!fields.contains(f)) {
                throw new RuleError(src + ": '" + name + "' has unknown field " + f + "; expected " + String.join(", ", fields));
            }
        }
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String f : fields) {
            if (!given.contains(f)) {
                throw new RuleError(src + ": '" + name + "' is missing field " + f);
            }
            out.put(f, nonEmpty(s, f, src + ": " + name));
        }
        return java.util.Collections.unmodifiableMap(out);
    }

    private static List<String> nonEmpty(JsonNode parent, String field, String where) {
        if (parent.get(field) == null) {
            throw new RuleError(where + "." + field + " must be a non-empty list");
        }
        List<String> words = Json.words(parent, field, where + "." + field);
        if (words.isEmpty()) {
            throw new RuleError(where + "." + field + " must be a non-empty list");
        }
        return words;
    }

    private static int positive(JsonNode root, String field, String src) {
        JsonNode n = root.get(field);
        if (n == null || !n.isInt() || n.asInt() < 1) {
            throw new RuleError(src + ": '" + field + "' must be an integer >= 1");
        }
        return n.asInt();
    }

    public boolean matchesHeader(String field, String text) {
        String folded = Json.fold(text);
        return header.get(field).stream().anyMatch(kw -> Json.fold(kw).equals(folded));
    }

    public boolean matchesResultColumn(String field, String text) {
        return resultColumns.get(field).stream().anyMatch(text::startsWith);
    }

    public boolean isDevice(String text) {
        return devices.isDevice(text);
    }

    /** A device family takes every other device: a name above a full set of result columns is a device too. */
    public boolean acceptsOtherDevices() {
        return devices.takesOtherDevices();
    }

    public int maxHeaderScanRows() {
        return maxHeaderScanRows;
    }

    public int deviceRowWindow() {
        return deviceRowWindow;
    }

    /** The words that find a device name: every device family's words. */
    public List<String> deviceKeywords() {
        return devices.words();
    }

    public Map<String, List<String>> header() {
        return header;
    }

    public Map<String, List<String>> resultColumns() {
        return resultColumns;
    }

    public String json() {
        return json;
    }
}
