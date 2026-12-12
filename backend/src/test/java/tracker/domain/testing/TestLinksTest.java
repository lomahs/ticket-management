package tracker.domain.testing;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import tracker.domain.testing.TestLinks.Candidate;

class TestLinksTest {
    @Test
    void anExecuteTaskHasTheWordExecute() {
        assertThat(TestLinks.isExecute("ITA Execute")).isTrue();
        assertThat(TestLinks.isExecute("itb execute test")).isTrue();
        assertThat(TestLinks.isExecute("ITA Create test case")).isFalse();
        assertThat(TestLinks.isExecute("Executed cases")).isFalse();
        assertThat(TestLinks.isExecute(null)).isFalse();
    }

    static final Candidate ITA_LOGIN = new Candidate("ITA Execute", "Function 1", "ITA");
    static final Candidate ITB_LOGIN = new Candidate("ITB Execute", "Function 1", "ITB");
    static final Candidate ITA_PAY = new Candidate("ITA Execute", "Pay", "ITA");

    @Test
    void theFunctionThatEndsTheFileNameIsSuggested() {
        assertThat(TestLinks.suggest("ITA-Execute_Function 1.xlsx", List.of(ITA_PAY, ITA_LOGIN))).isEqualTo(ITA_LOGIN);
        assertThat(TestLinks.suggest("ita-execute_function  1.XLSX", List.of(ITA_LOGIN))).isEqualTo(ITA_LOGIN);
        assertThat(TestLinks.suggest("TC_Sample_01.xlsx", List.of(ITA_LOGIN))).isNull();
    }

    @Test
    void aCreateFileGetsNoSuggestion() {
        assertThat(TestLinks.suggest("ITA-Create_Function 1.xlsx", List.of(ITA_LOGIN))).isNull();
        assertThat(TestLinks.suggest("ITA/ITA-Create test case_Function 1.xlsx", List.of(ITA_LOGIN))).isNull();
    }

    @Test
    void theSamePhaseWinsWhenTwoPhasesHaveTheFunction() {
        assertThat(TestLinks.suggest("ITB-Execute_Function 1.xlsx", List.of(ITA_LOGIN, ITB_LOGIN))).isEqualTo(ITB_LOGIN);
        assertThat(TestLinks.suggest("Execute_Function 1.xlsx", List.of(ITA_LOGIN, ITB_LOGIN))).isNull();
    }
}
