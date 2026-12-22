package tracker.application.ports;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import tracker.domain.testing.TestingReportGroup;

public interface TestingGroupRepository {
    List<TestingReportGroup> list();
    Optional<TestingReportGroup> find(long id);
    Map<String, String> titles(Set<String> epics);
    TestingReportGroup save(TestingReportGroup group, String by, String at);
    boolean delete(long id);
}
