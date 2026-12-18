package tracker.application.ports;

import java.nio.file.Path;
import java.util.List;
import java.util.Set;

import com.fasterxml.jackson.annotation.JsonCreator;

import tracker.domain.testing.ResultStatuses;
import tracker.domain.testing.SheetConfig;
import tracker.domain.testing.SheetReport;
import tracker.domain.testing.SheetLabels;
import tracker.domain.testing.TestCase;
import tracker.domain.testing.ToolIssue;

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
    default Read read(Path file) {
        return read(file, true);
    }

    Read read(Path file, boolean manageScope);

    enum Operation {
        CREATE, CHECK, UPDATE;

        @Override
        public String toString() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }

        @JsonCreator
        public static Operation parse(String value) {
            return switch (value) {
                case "create" -> CREATE;
                case "check" -> CHECK;
                case "update" -> UPDATE;
                default -> throw new IllegalArgumentException("Unknown TOOL_DATA operation");
            };
        }
    }

    /**
     * Differences are reported only for complete layouts.
     * @param sheets what was read on each sheet with an error or a difference, item by item
     */
    record Detection(List<SheetConfig> blocks, List<ToolIssue> issues, List<ToolIssue> differences, List<SheetReport> sheets) {
        public Detection(List<SheetConfig> blocks, List<ToolIssue> issues, List<ToolIssue> differences) {
            this(blocks, issues, differences, List.of());
        }

        public static Detection failed(ToolIssue issue) {
            return new Detection(List.of(), List.of(issue), List.of());
        }

        public boolean needsWrite(Operation operation) {
            return issues.isEmpty() && !blocks.isEmpty()
                    && (operation == Operation.CREATE || operation == Operation.UPDATE && !differences.isEmpty());
        }
    }

    /** Inspect the current workbook and, for Create or Update, save that same workbook only when validation succeeds. */
    default Detection toolData(Path file, SheetLabels labels, Operation operation) {
        return toolData(file, labels, operation, true);
    }

    Detection toolData(Path file, SheetLabels labels, Operation operation, boolean manageScope);

    /** The rows whose result cells Clear results would empty: rows with a result cell filled and a status not in {@code keep}. */
    default ClearPlan planClear(Path file, ResultStatuses statuses, Set<String> keep) {
        return planClear(file, statuses, keep, true);
    }

    ClearPlan planClear(Path file, ResultStatuses statuses, Set<String> keep, boolean manageScope);

    /** Empties result, test date, PIC, ticket and note of the rows {@link #planClear} names. */
    default void applyClear(Path file, ResultStatuses statuses, Set<String> keep) {
        applyClear(file, statuses, keep, true);
    }

    void applyClear(Path file, ResultStatuses statuses, Set<String> keep, boolean manageScope);
}
