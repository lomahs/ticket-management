package tracker.application.ports;

import org.jspecify.annotations.Nullable;

/** The folder picker of the machine that runs Team Tracker (R1: the admin's or PIM's own machine). */
public interface FolderDialog {
    /** The folder picked, or null when the dialog is cancelled; starts at {@code initial} when given. */
    @Nullable String choose(@Nullable String initial);
}
