package tracker.adapters.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.DemoTest;

/** The demo seeds the Devices area: one expired device and one Overdue borrowing ("today" = 2026-10-07). */
@DemoTest
@AutoConfigureMockMvc
class ApiDevicesDemoTest extends ApiTestSupport {
    @Test
    void demoDevices() throws Exception {
        JsonNode rows = call(get("/api/v1/devices")).json();
        assertThat(rows).extracting(r -> r.get("device").get("asset_code").asText()).contains("IP-001", "IP-002", "IPD-001", "PR-001", "AN-001");
        assertThat(rows).filteredOn(r -> r.get("expired").asBoolean()).extracting(r -> r.get("device").get("asset_code").asText())
                .containsExactly("IPD-001");
        assertThat(rows).filteredOn(r -> r.get("overdue").asBoolean()).extracting(r -> r.get("device").get("asset_code").asText())
                .containsExactly("AN-001");
        assertThat(call(get("/api/v1/devices/borrowings")).json()).hasSize(4);
    }
}
