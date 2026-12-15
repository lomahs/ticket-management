package tracker.application.ports;

import java.nio.file.Path;
import java.util.List;
import java.util.Set;

import tracker.domain.testing.ResultStatuses;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.TestCase;

/** The Excel test case files: read them, detect their layout, write TOOL_DATA and clear results. */
public interface TestWorkbooks {
    /** A workbook that cannot be read or written; the message names the file and what is wrong. */
    class Failed extends RuntimeException {
        public Failed(String message) {
            super(message);
        }
    }

    /** @param blocks the TOOL_DATA rows (none without the sheet); @param cases every case of every block */
    record Read(boolean hasToolData, List<SheetConfig> blocks, List<TestCase> cases) {
    }

    record ClearBlock(String sheet, String device, int rows) {
    }

    /** The rows Clear results would empty, per block. */
    record ClearPlan(List<ClearBlock> blocks) {
        public int rows() {
            return blocks.stream().mapToInt(ClearBlock::rows).sum();
        }
    }

    /** Reads the TOOL_DATA sheet and the cases it points at; a workbook without the sheet has no cases. */
    Read read(Path file);

    /** The TOOL_DATA rows the sheets' labels give. */
    List<SheetConfig> detect(Path file, SheetLabels labels);

    /** Writes {@code blocks} as the TOOL_DATA sheet, in place of the one there is. */
    void writeToolData(Path file, List<SheetConfig> blocks);

    /** The rows whose result cells Clear results would empty: rows with a result cell filled and a status not in {@code keep}. */
    ClearPlan planClear(Path file, ResultStatuses statuses, Set<String> keep);

    /** Empties result, test date, PIC, ticket and note of the rows {@link #planClear} names. */
    void applyClear(Path file, ResultStatuses statuses, Set<String> keep);
}
