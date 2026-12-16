package tracker.domain.testing;

import org.jspecify.annotations.Nullable;

/**
 * A test case row of one device block, its cells as read: trimmed text, blank as "". The Test Date is ISO
 * {@code yyyy-MM-dd}, or null when blank or not a date.
 */
public record TestCase(String sheet, String device, int row, String caseNo, String scope, String result,
                       @Nullable String testDate, String pic, String ticketId, String note) {
    public TestCase withoutScope() {
        return scope.isEmpty() ? this : new TestCase(sheet, device, row, caseNo, "", result, testDate, pic, ticketId, note);
    }
}
