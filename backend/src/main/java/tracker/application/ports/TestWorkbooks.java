package tracker.application.ports;

import java.nio.file.Path;
import java.util.List;
import java.util.Set;

import com.fasterxml.jackson.annotation.JsonCreator;

import org.jspecify.annotations.Nullable;
import tracker.domain.testing.TestingConfig;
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
    record Read(boolean hasToolData, List<SheetConfig> blocks, List<TestCase> cases, @Nullable String error) {
        public Read(boolean hasToolData, List<SheetConfig> blocks, List<TestCase> cases) {
            this(hasToolData, blocks, cases, null);
        }

        public Read {
            blocks = List.copyOf(blocks);
            cases = List.copyOf(cases);
        }
    }

    record ClearBlock(String sheet, String device, int rows) {
    }

    /** The rows Clear results would empty, per block. */
    record ClearPlan(List<ClearBlock> blocks, String token) {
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

        public static boolean onlyWrongOrder(List<ToolIssue> issues) {
            return !issues.isEmpty() && issues.stream().allMatch(issue -> issue.code() == ToolIssue.Code.RESULT_COLUMNS_ORDER);
        }

        public boolean validFor(Operation operation, boolean force) {
            return issues.isEmpty() || (force && (operation == Operation.CREATE || operation == Operation.UPDATE)
                    && onlyWrongOrder(issues));
        }

        public boolean needsWrite(Operation operation, boolean force) {
            return validFor(operation, force) && !blocks.isEmpty()
                    && (operation == Operation.CREATE || operation == Operation.UPDATE && !differences.isEmpty());
        }
    }

    /** Inspect the current workbook and, for Create or Update, save that same workbook only when validation succeeds. */
    default Detection toolData(Path file, SheetLabels labels, Operation operation) {
        return toolData(file, labels, operation, true);
    }

    default Detection toolData(Path file, SheetLabels labels, Operation operation, boolean manageScope) {
        return toolData(file, labels, operation, manageScope, false);
    }

    Detection toolData(Path file, SheetLabels labels, Operation operation, boolean manageScope, boolean force);

    /** A preview is specific to a workbook, its configuration and kept statuses. */
    ClearPlan planClear(Path file, TestingConfig config, Set<String> keep);

    /** Verify the token before writing and return the plan actually applied. */
    ClearPlan applyClear(Path file, TestingConfig config, Set<String> keep, String token);
}
