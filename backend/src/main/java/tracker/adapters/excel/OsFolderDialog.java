package tracker.adapters.excel;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import tracker.application.AppError.Invalid;
import tracker.application.ports.FolderDialog;

/** The OS folder dialog: {@code osascript} on macOS, a WinForms FolderBrowserDialog through PowerShell on Windows. */
@Component
public class OsFolderDialog implements FolderDialog {
    private static final long WAIT_MINUTES = 10;

    @Override
    public @Nullable String choose(@Nullable String initial) {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        List<String> command;
        if (os.contains("mac")) {
            String at = initial == null || initial.isBlank() ? "" : " default location (POSIX file \"" + quote(initial) + "\")";
            command = List.of("osascript", "-e", "POSIX path of (choose folder with prompt \"Test case folder\"" + at + ")");
        } else if (os.contains("win")) {
            String start = initial == null ? "" : "$d.SelectedPath = '" + initial.replace("'", "''") + "';";
            command = List.of("powershell", "-NoProfile", "-STA", "-Command",
                    "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog;" + start
                            + "if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }");
        } else {
            throw new Invalid("Type the folder path", "path");
        }
        try {
            Process p = new ProcessBuilder(command).redirectErrorStream(false).start();
            if (!p.waitFor(WAIT_MINUTES, TimeUnit.MINUTES)) {
                p.destroy();
                return null;
            }
            String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8).strip();
            if (p.exitValue() != 0 || out.isEmpty()) {
                return null;
            }
            return out.length() > 1 && out.endsWith("/") ? out.substring(0, out.length() - 1) : out;
        } catch (IOException e) {
            throw new Invalid("The folder dialog cannot open here; type the folder path", "path");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    private static String quote(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
