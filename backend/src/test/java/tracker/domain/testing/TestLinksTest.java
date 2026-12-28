package tracker.domain.testing;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import tracker.domain.testing.TestLinks.Candidate;

class TestLinksTest {
    @Test
    void theFunctionThatEndsTheFileNameIsDetectedCaseAndSpacingAside() {
        List<String> fns = List.of("Book-Search", "Book-Detail");
        assertThat(TestLinks.detect("ITA-Execute_Book-Detail.xlsx", fns)).containsExactly("Book-Detail");
        assertThat(TestLinks.detect("ITA/ita-execute_book - detail.XLSX", fns)).containsExactly("Book-Detail");
        assertThat(TestLinks.detect("TC_Sample_01.xlsx", fns)).isEmpty();
    }

    @Test
    void canonicalEquivalentsMatchOnEitherSideWithoutChangingTheJiraName() {
        var fn = new Candidate("T", "Execute", "Đa\u0306ng nhập", "ITA");
        assertThat(TestLinks.suggest("ITA/TC_Đăng nhập.xlsx", List.of(fn))).isEqualTo(fn);
        assertThat(TestLinks.detect("TC_カ\u3099.xlsx", List.of("ガ"))).containsExactly("ガ");
        assertThat(TestLinks.detect("TC_ガ.xlsx", List.of("カ\u3099"))).containsExactly("カ\u3099");
    }

    @Test
    void theWholeEndOfTheNameMustBeTheFunction() {
        // "refund" ends "Partial refund" only inside a word once spacing is aside, so it is not a match
        assertThat(TestLinks.detect("ITA-Execute_Partial refund.xlsx", List.of("Refund", "Partial refund"))).containsExactly("Partial refund");
        assertThat(TestLinks.detect("Login.xlsx", List.of("Login"))).containsExactly("Login");
    }

    @Test
    void everyFunctionThatMatchesIsReturned() {
        assertThat(TestLinks.detect("ITA-Execute_Pay.xlsx", List.of("Pay", "pay"))).containsExactly("Pay", "pay");
    }

    static final Candidate ITA_LOGIN = new Candidate("PAY-1", "ITA Execute", "Function 1", "ITA");
    static final Candidate ITB_LOGIN = new Candidate("PAY-2", "ITB Execute", "Function 1", "ITB");
    static final Candidate ITA_PAY = new Candidate("PAY-1", "ITA Execute", "Pay", "ITA");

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
        Candidate noPhase = new Candidate("PAY-3", "UAT Execute", "Function 1", null);
        assertThat(TestLinks.suggest("ITA-Execute_Function 1.xlsx", List.of(ITA_LOGIN, noPhase))).isEqualTo(ITA_LOGIN);
    }

    @Test
    void suggestionUsesTheRelativePathForCreateAndPhaseWords() {
        var ita = new Candidate("PAY-1", "ITA Execute", "Login", "ITA");
        var itb = new Candidate("PAY-2", "ITB Execute", "Login", "ITB");
        assertThat(TestLinks.suggest("ITA/Execute_Login.xlsx", List.of(ita, itb))).isEqualTo(ita);
        assertThat(TestLinks.suggest("Create/Execute_Login.xlsx", List.of(ita))).isNull();
    }

    @Test
    void suggestionIgnoresSpacingInTheFunctionSuffix() {
        var book = new Candidate("PAY-1", "ITA Execute", "Book-Detail", "ITA");
        assertThat(TestLinks.suggest("ITA/ITA-Execute_Book - Detail.xlsx", List.of(book))).isEqualTo(book);
        assertThat(TestLinks.suggest("ITA-Execute_Function1.xlsx", List.of(ITA_LOGIN))).isEqualTo(ITA_LOGIN);
        assertThat(TestLinks.suggest("ITA-Create_Function1.xlsx", List.of(ITA_LOGIN))).isNull();
    }
}
