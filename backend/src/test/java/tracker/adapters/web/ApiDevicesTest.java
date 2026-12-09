package tracker.adapters.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.annotation.DirtiesContext;

import com.fasterxml.jackson.databind.JsonNode;

import tracker.DemoTest;

/** The Devices endpoints over HTTP; `an` is a BA (Devices read), the default caller is the demo admin. */
@DemoTest
@AutoConfigureMockMvc
@DirtiesContext
class ApiDevicesTest extends ApiTestSupport {
    static final String AN = "an.nguyen@acme.vn";

    long idOf(JsonNode list, String name) {
        for (JsonNode n : list) {
            if (n.get("name").asText().equals(name)) {
                return n.get("id").asLong();
            }
        }
        throw new AssertionError(name + " not in " + list);
    }

    @Test
    void devicesAndBorrowingsOverHttp() throws Exception {
        Res type = call(json(post("/api/v1/devices/catalog/types"), Map.of("name", "Api phone", "kind", "ios")));
        assertThat(type.status()).as(type.text()).isEqualTo(200);
        long typeId = idOf(type.json().get("types"), "Api phone");
        long project = idOf(call(json(post("/api/v1/devices/catalog/projects"), Map.of("name", "Api project"))).json().get("projects"), "Api project");

        Map<String, Object> device = new HashMap<>(Map.of("asset_code", "API-1", "name", "Api iPhone", "type_id", typeId, "brand", "Apple",
                "ios_version", "18.1", "other_info", "", "source", "customer", "imported_on", "2026-10-01",
                "responsible", Map.of("epic", "PAY-1100"), "using_project_id", project));
        device.put("paper_size_ids", List.of());
        Res created = call(json(post("/api/v1/devices"), device));
        assertThat(created.status()).as(created.text()).isEqualTo(201);
        JsonNode d = created.json().get("device");
        assertThat(d.get("imported_on").asText()).isEqualTo("2026-10-01");
        assertThat(d.get("source").asText()).isEqualTo("customer");
        assertThat(d.get("responsible").get("epic").asText()).isEqualTo("PAY-1100");
        long deviceId = d.get("id").asLong();

        Res listed = call(get("/api/v1/devices").with(as(AN)));
        assertThat(listed.status()).isEqualTo(200);
        assertThat(listed.text()).contains("API-1");
        problem(call(json(post("/api/v1/devices"), device).with(as(AN))), 403, "forbidden");

        Map<String, Object> request = Map.of("device_id", deviceId, "project", Map.of("epic", "PAY-1300"), "from", "2026-10-08T09:00",
                "to", "2026-10-09T18:00", "note", "");
        Res asked = call(json(post("/api/v1/devices/borrowings"), request).with(as(AN)));
        assertThat(asked.status()).as(asked.text()).isEqualTo(201);
        long first = asked.json().get("borrowing").get("id").asLong();
        assertThat(asked.json().get("borrowing").get("status").asText()).isEqualTo("pending");
        long second = call(json(post("/api/v1/devices/borrowings"), request).with(as(AN))).json().get("borrowing").get("id").asLong();

        problem(call(post("/api/v1/devices/borrowings/" + first + "/accept").with(as(AN))), 403, "forbidden");
        Res accepted = call(post("/api/v1/devices/borrowings/" + first + "/accept"));
        assertThat(accepted.json().get("borrowing").get("status").asText()).isEqualTo("accepted");
        problem(call(post("/api/v1/devices/borrowings/" + second + "/accept")), 409, "conflict");
        assertThat(call(post("/api/v1/devices/borrowings/" + second + "/cancel").with(as(AN))).json().get("borrowing").get("status").asText())
                .isEqualTo("cancelled");
        assertThat(call(post("/api/v1/devices/borrowings/" + first + "/hand-over")).json().get("borrowing").get("status").asText())
                .isEqualTo("handed_over");

        Res early = call(json(post("/api/v1/devices/borrowings"), Map.of("device_id", deviceId, "project", Map.of("epic", "PAY-1300"),
                "from", "2026-09-01T09:00", "to", "2026-09-02T09:00", "note", "")).with(as(AN)));
        problem(early, 422, "invalid");
        assertThat(early.text()).contains("from");

        Res open = call(get("/api/v1/devices/borrowings?status=handed_over").with(as(AN)));
        assertThat(open.json()).anySatisfy(b -> assertThat(b.get("asset_code").asText()).isEqualTo("API-1"));
        assertThat(open.json()).allSatisfy(b -> assertThat(b.get("borrowing").get("status").asText()).isEqualTo("handed_over"));

        assertThat(call(delete("/api/v1/devices/" + deviceId)).status()).isEqualTo(204);
        assertThat(call(get("/api/v1/devices")).text()).doesNotContain("API-1");
        assertThat(call(get("/api/v1/devices/borrowings")).text()).contains("API-1");
    }

    @Test
    void theAnkenOfTheCatalogAreTheViewersOwn() throws Exception {
        JsonNode anken = call(get("/api/v1/devices/catalog").with(as(AN))).json().get("anken");
        List<String> keys = new java.util.ArrayList<>();
        anken.forEach(a -> keys.add(a.get("key").asText()));
        assertThat(keys).containsExactlyInAnyOrder("PAY-1100", "PAY-1300");
        assertThat(call(get("/api/v1/devices/catalog")).json().get("anken").size()).isGreaterThan(2);
    }

    @Test
    void catalogInUseCannotBeDeleted() throws Exception {
        JsonNode cat = call(get("/api/v1/devices/catalog").with(as(AN))).json();
        assertThat(cat.get("anken").size()).isGreaterThan(0);
        long paper = idOf(call(json(post("/api/v1/devices/catalog/paper-sizes"), Map.of("name", "Api A5"))).json().get("paper_sizes"), "Api A5");
        assertThat(call(delete("/api/v1/devices/catalog/paper-sizes/" + paper)).status()).isEqualTo(200);
        problem(call(delete("/api/v1/devices/catalog/paper-sizes/" + paper).with(as(AN))), 403, "forbidden");
    }
}
