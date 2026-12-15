package tracker.domain.devices;

import org.jspecify.annotations.Nullable;

/** A project of the Devices area: an anken (tracked epic) or a project of the hand-entered list; exactly one of them. */
public record ProjectRef(@Nullable String epic, @Nullable Long projectId) {
    public ProjectRef {
        if ((epic == null) == (projectId == null)) {
            throw new IllegalArgumentException("A project is an anken or a project of the list, exactly one of them");
        }
    }

    public static ProjectRef anken(String epic) {
        return new ProjectRef(epic, null);
    }

    public static ProjectRef own(long projectId) {
        return new ProjectRef(null, projectId);
    }
}
