package tracker.domain.testing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

import tracker.domain.RuleError;

class TestingVocabularyTest {

    @Test
    void defaultsClassifyLikeTheOldApp() {
        ResultStatuses s = TestingConfig.defaults().statuses();
        assertThat(s.classify("OK", "an")).isEqualTo("OK");
        assertThat(s.classify("ng", "an")).isEqualTo("NG");
        assertThat(s.classify("保留", "an")).isEqualTo("Pending");
        assertThat(s.classify("対象外", "an")).isEqualTo("Cancel");
        assertThat(s.classify("対象外", "")).isEqualTo("OOS");
        assertThat(s.classify("", "an")).isEqualTo("NYS");
        assertThat(s.classify("??", "an")).isEqualTo("Other");
    }

    @Test
    void workedRemainingExecuted() {
        ResultStatuses s = TestingConfig.defaults().statuses();
        assertThat(s.remaining("NYS")).isTrue();
        assertThat(s.remaining("Pending")).isTrue();
        assertThat(s.worked("Cancel")).isTrue();
        assertThat(s.executed("Cancel")).isFalse();
        assertThat(s.worked("OOS")).isFalse();
        assertThat(s.counted("OOS")).isFalse();
    }

    @Test
    void inScopeLeavesOutExcludedStatusesAndGroups() {
        TestingConfig c = TestingConfig.defaults();
        assertThat(c.inScope("OK", "FPT")).isTrue();
        assertThat(c.inScope("OK", "JP")).isFalse();
        assertThat(c.inScope("OOS", "FPT")).isFalse();
        assertThat(c.inScope("OK", "nobody configured this")).isFalse();
    }

    @Test
    void deviceFamiliesMatchBySubstringFirstWins() {
        DeviceFamilies d = TestingConfig.defaults().devices();
        assertThat(d.familyOf("iPhone Max size")).isEqualTo("iPhone");
        assertThat(d.familyOf("Pixel 8")).isEqualTo("Pixel 8");
        assertThat(d.families()).extracting(DeviceFamilies.Family::key).containsExactly("iPhone", "iPad");
    }

    @Test
    void aStoredFamilyWithoutWordsLoadsFindsNoDeviceAndCannotBeSaved() {
        String json = "{\"families\":[{\"key\":\"X\",\"match\":[]},{\"key\":\"P\",\"match\":[\"Pad\"]},{\"key\":\"Y\"}]}";
        DeviceFamilies d = DeviceFamilies.parse(json);
        assertThat(d.withoutWords()).containsExactly("X", "Y");
        assertThat(d.familyOf("iPad Air")).isEqualTo("P");
        assertThat(d.familyOf("Pixel 8")).isEqualTo("Pixel 8");
        assertThat(d.isDevice("Pixel 8")).isFalse();
        assertThatThrownBy(() -> TestingConfig.validate(TestingConfig.DEVICE_GROUPS, json))
                .isInstanceOf(RuleError.class).hasMessageContaining("'X', 'Y'");
        TestingConfig.validate(TestingConfig.DEVICE_GROUPS, "{\"families\":[{\"key\":\"P\",\"match\":[\"Pad\"]}]}");
    }

    @Test
    void theDeviceWordsAreTheFamiliesWordsAndAnOldDeviceKeywordsFieldIsIgnored() {
        SheetLabels l = TestingConfig.defaults().labels();
        assertThat(l.isDevice("iPhone 15")).isTrue();
        assertThat(l.isDevice("Android")).isFalse();
        String old = TestingConfig.defaultJson(TestingConfig.SHEET_LABELS).replaceFirst("\\{", "{\"device_keywords\":[\"pad\"],");
        assertThat(SheetLabels.parse(old).maxHeaderScanRows()).isEqualTo(100);
    }

    @Test
    void sheetLabelsKeepEveryField() {
        SheetLabels l = TestingConfig.defaults().labels();
        assertThat(l.maxHeaderScanRows()).isEqualTo(100);
        assertThat(l.header()).containsKeys("test_no_col", "scope_col");
        assertThat(l.resultColumns()).containsKeys("result_col", "test_date_col", "pic_col", "ticket_id_col", "note_col");
    }

    @Test
    void invalidConfigsAreRefused() {
        assertThatThrownBy(() -> ResultStatuses.parse("{\"statuses\":[]}")).isInstanceOf(RuleError.class);
        assertThatThrownBy(() -> ScopeGroups.parse(
                "{\"groups\":[],\"fallback\":{\"key\":\"O\",\"label\":\"O\",\"excluded\":true}}"))
                .isInstanceOf(RuleError.class);
        assertThatThrownBy(() -> DeviceFamilies.parse(
                "{\"families\":[{\"key\":\"P\",\"match\":[\"Pad\"]},{\"key\":\"M\",\"match\":[\"iPad mini\"]}]}"))
                .isInstanceOf(RuleError.class);
        assertThatThrownBy(() -> SheetLabels.parse("{\"header\":{}}")).isInstanceOf(RuleError.class);
        assertThatThrownBy(() -> ResultStatuses.parse("not json")).isInstanceOf(RuleError.class);
    }
}
