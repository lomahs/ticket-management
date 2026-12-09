package tracker.domain.devices;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

class DeviceRulesTest {
    static Device device(@Nullable String ios, List<Long> paper, @Nullable LocalDate expires) {
        return new Device(1, "A-001", "Device", 1, "Brand", ios, "", DeviceSource.ADMIN, LocalDate.parse("2026-10-01"), expires,
                ProjectRef.own(1), 1, null, paper, false);
    }

    static void refused(Runnable r, String field) {
        assertThatThrownBy(r::run).isInstanceOf(DeviceRuleError.class).extracting(e -> ((DeviceRuleError) e).field()).isEqualTo(field);
    }

    @Test
    void fieldsFollowTheTypeKind() {
        refused(() -> DeviceRules.check(device("18.1", List.of(), null), TypeKind.PRINTER), "ios_version");
        refused(() -> DeviceRules.check(device(null, List.of(1L), null), TypeKind.IOS), "paper_size_ids");
        refused(() -> DeviceRules.check(device("18.1", List.of(), null), TypeKind.OTHER), "ios_version");
        refused(() -> DeviceRules.check(device(null, List.of(1L), null), TypeKind.OTHER), "paper_size_ids");
        DeviceRules.check(device("18.1", List.of(), null), TypeKind.IOS);
        DeviceRules.check(device(null, List.of(1L, 2L), null), TypeKind.PRINTER);
        DeviceRules.check(device(null, List.of(), null), TypeKind.OTHER);
    }

    @Test
    void expiryIsNotBeforeImport() {
        refused(() -> DeviceRules.check(device(null, List.of(), LocalDate.parse("2026-09-30")), TypeKind.OTHER), "expires_on");
        DeviceRules.check(device(null, List.of(), LocalDate.parse("2026-10-01")), TypeKind.OTHER);
    }

    @Test
    void expiredAfterTheExpiryDate() {
        Device d = device(null, List.of(), LocalDate.parse("2026-10-06"));
        assertThat(DeviceRules.expired(d, LocalDate.parse("2026-10-06"))).isFalse();
        assertThat(DeviceRules.expired(d, LocalDate.parse("2026-10-07"))).isTrue();
        assertThat(DeviceRules.expired(device(null, List.of(), null), LocalDate.parse("2030-01-01"))).isFalse();
    }
}
