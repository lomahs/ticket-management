package tracker.domain.testing;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/** The counts of Summary, Daily and a function's test chip, classified with the config of the moment (not of the upload). */
public final class TestFigures {
    private TestFigures() {
    }

    /**
     * @param counts every status key, zero included
     * @param total  the counted (not excluded) statuses only
     * @param items  the test items (rows of a sheet) with a counted case on this row, by their index in the file, ascending;
     *               none when Total Item is off
     */
    public record SummaryRow(String scopeGroup, long fileId, String device, String family, Map<String, Integer> counts, int total,
                             List<Integer> items) {
    }

    /** @param counts the statuses of the day's cases; @param executed the executed ones (R12) */
    public record DailyRow(long fileId, String device, String date, String pic, Map<String, Integer> counts, int executed) {
    }

    /**
     * @param total  In Scope cases (R16)
     * @param worked of them, worked (R11)
     * @param issues of them, the open issues by status in config order ({@link ResultStatuses#openIssue}), zero left out
     */
    public record FileCounts(int total, int worked, Map<String, Integer> issues) {
    }

    /** A row per (scope group, file, device): groups in config order, then files by id, devices as they come. */
    public static List<SummaryRow> summary(Map<Long, List<TestCase>> byFile, TestingConfig c) {
        ResultStatuses st = c.statuses();
        Map<List<Object>, Map<String, Integer>> rows = new LinkedHashMap<>();
        Map<List<Object>, TreeSet<Integer>> items = new HashMap<>();
        byFile.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(e -> {
            // A test item is a row of a sheet: its cases on every device share it.
            Map<List<Object>, Integer> index = new HashMap<>();
            for (TestCase tc : e.getValue()) {
                String group = c.scopes().groupOf(tc.scope());
                List<Object> key = List.of(group, e.getKey(), tc.device());
                Map<String, Integer> counts = rows.computeIfAbsent(key, k -> zeros(st));
                String status = st.classify(tc.result(), tc.pic());
                counts.merge(status, 1, Integer::sum);
                int item = index.computeIfAbsent(List.of(tc.sheet(), tc.row()), k -> index.size());
                TreeSet<Integer> listed = items.computeIfAbsent(key, k -> new TreeSet<>());
                if (st.showTotalItem() && st.counted(status)) listed.add(item);
            }
        });
        List<String> order = c.scopes().groups().stream().map(ScopeGroups.Group::key).toList();
        List<SummaryRow> out = new ArrayList<>();
        rows.forEach((k, counts) -> {
            int total = countedTotal(counts, st);
            String device = (String) k.get(2);
            out.add(new SummaryRow((String) k.get(0), (Long) k.get(1), device, c.devices().familyOf(device), counts, total,
                    List.copyOf(items.get(k))));
        });
        out.sort(Comparator.comparingInt((SummaryRow r) -> order.indexOf(r.scopeGroup())).thenComparingLong(SummaryRow::fileId));
        return out;
    }

    public record FileSheetRow(String sheet, String scopeGroup, String device, String family, Map<String, Integer> counts, int total) {
    }

    /** Keep every group, including excluded ones. Sheets follow first appearance in the upload. */
    public static List<FileSheetRow> fileRows(List<TestCase> cases, TestingConfig c) {
        record Key(String sheet, String group, String device) {}
        var sheets = new LinkedHashMap<String, Integer>();
        var rows = new LinkedHashMap<Key, Map<String, Integer>>();
        ResultStatuses st = c.statuses();
        for (TestCase tc : cases) {
            sheets.putIfAbsent(tc.sheet(), sheets.size());
            Key key = new Key(tc.sheet(), c.scopes().groupOf(tc.scope()), tc.device());
            rows.computeIfAbsent(key, k -> zeros(st)).merge(st.classify(tc.result(), tc.pic()), 1, Integer::sum);
        }
        var order = c.scopes().groups().stream().map(ScopeGroups.Group::key).toList();
        var out = new ArrayList<FileSheetRow>();
        rows.forEach((k, counts) -> out.add(new FileSheetRow(k.sheet(), k.group(), k.device(),
                c.devices().familyOf(k.device()), counts, countedTotal(counts, st))));
        out.sort(Comparator.comparingInt((FileSheetRow r) -> sheets.get(r.sheet()))
                .thenComparingInt(r -> order.indexOf(r.scopeGroup())).thenComparing(FileSheetRow::device));
        return out;
    }

    private static int countedTotal(Map<String, Integer> counts, ResultStatuses st) {
        return counts.entrySet().stream().filter(x -> st.counted(x.getKey())).mapToInt(Map.Entry::getValue).sum();
    }

    /**
     * A row per (file, device, date, PIC) of the cases of groups that are not excluded dated up to {@code today}: a case without
     * a Test Date or dated after today is not tested yet (2026-12-20).
     */
    public static List<DailyRow> daily(Map<Long, List<TestCase>> byFile, TestingConfig c, String today) {
        ResultStatuses st = c.statuses();
        Map<List<Object>, Map<String, Integer>> rows = new LinkedHashMap<>();
        byFile.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(e -> {
            for (TestCase tc : e.getValue()) {
                if (tc.testDate() == null || tc.testDate().compareTo(today) > 0 || c.scopes().excluded(c.scopes().groupOf(tc.scope()))) continue;
                rows.computeIfAbsent(List.of(e.getKey(), tc.device(), tc.testDate(), tc.pic()), k -> new LinkedHashMap<>())
                        .merge(st.classify(tc.result(), tc.pic()), 1, Integer::sum);
            }
        });
        List<DailyRow> out = new ArrayList<>();
        rows.forEach((k, counts) -> out.add(new DailyRow((Long) k.get(0), (String) k.get(1), (String) k.get(2), (String) k.get(3),
                Map.copyOf(counts), counts.entrySet().stream().filter(x -> st.counted(x.getKey()) && st.executed(x.getKey())).mapToInt(Map.Entry::getValue).sum())));
        out.sort(Comparator.comparingLong(DailyRow::fileId).thenComparing(DailyRow::date).thenComparing(DailyRow::pic));
        return out;
    }

    public static FileCounts functionCounts(List<TestCase> cases, TestingConfig c) {
        int total = 0;
        int worked = 0;
        Map<String, Integer> issues = new LinkedHashMap<>();
        for (TestCase tc : cases) {
            String key = c.statuses().classify(tc.result(), tc.pic());
            if (!c.inScope(key, tc.scope())) continue;
            total++;
            if (c.statuses().worked(key)) worked++;
            if (c.statuses().openIssue(key)) issues.merge(key, 1, Integer::sum);
        }
        return new FileCounts(total, worked, ordered(issues, c.statuses()));
    }

    /**
     * Missing data (2026-12-20), for a case with a result: OK needs a Test date not after today and a PIC; a {@code needs_reason}
     * status (NG, NG-OK, Pending, Cancel) needs them too, and a Ticket ID or a Note; a status derived from one (OOS: a Cancel
     * without a PIC) needs only a Ticket ID or a Note. The empty status and the fallback (Other) never miss data.
     */
    public static boolean missingData(TestCase tc, String key, ResultStatuses st, String today) {
        if (tc.result().isBlank()) return false;
        boolean noReason = tc.ticketId().isBlank() && tc.note().isBlank();
        String source = st.source(key);
        if (!source.equals(key)) return st.needsReason().contains(source) && noReason;
        if (!st.counted(key)) return false;
        boolean noDate = tc.testDate() == null || tc.testDate().compareTo(today) > 0;
        return noDate || tc.pic().isBlank() || st.needsReason().contains(key) && noReason;
    }

    /** The counts in config order. */
    public static Map<String, Integer> ordered(Map<String, Integer> counts, ResultStatuses st) {
        Map<String, Integer> m = new LinkedHashMap<>();
        st.keys().forEach(k -> { if (counts.containsKey(k)) m.put(k, counts.get(k)); });
        return m;
    }

    private static Map<String, Integer> zeros(ResultStatuses st) {
        Map<String, Integer> m = new LinkedHashMap<>();
        st.keys().forEach(k -> m.put(k, 0));
        return m;
    }
}
