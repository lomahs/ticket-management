package tracker.domain.devices;

import tracker.domain.RuleError;

/** A broken device or borrowing rule, with the request field it is about. */
public class DeviceRuleError extends RuleError {
    private final String field;

    public DeviceRuleError(String detail, String field) {
        super(detail);
        this.field = field;
    }

    public String field() {
        return field;
    }
}
