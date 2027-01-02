package tracker.application.ports;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import tracker.domain.testing.TestCase;

/** The uploaded test case files of each anken, their cases and function link, the folders and the testing config. */
public interface TestingRepository {
    /**
     * @param phase        the selected phase when the file has no Task
     * @param taskKey      the Jira Task the file is linked to; null when not linked
     * @param taskName     that Task's name as the Detail plan names it (without its leading {@code [...]} groups)
     * @param functionName the function of the Task's sub-tasks the file is linked to; null until it is picked
     */
    record TestFile(long id, String epic, String name, @Nullable String phase, @Nullable String taskKey, @Nullable String taskName, @Nullable String functionName,
                    int blocks, String uploadedAt, String uploadedBy) {
        public TestFile withLink(@Nullable String key, @Nullable String task, @Nullable String function) {
            return new TestFile(id, epic, name, phase, key, task, function, blocks, uploadedAt, uploadedBy);
        }

        public TestFile withPhase(@Nullable String selected) {
            return new TestFile(id, epic, name, selected, null, null, null, blocks, uploadedAt, uploadedBy);
        }
    }

    boolean manageScope(String epic);

    void saveManageScope(String epic, boolean manage);

    @Nullable String folder(String epic);

    /** Changing the path also clears the anken's tracking exclusions. */
    void saveFolder(String epic, String path);

    Set<String> untracked(String epic);

    /** Marks the folder-relative name untracked; its upload and link are kept. */
    void untrack(String epic, String name, String by, String at);

    void track(String epic, String name);

    /** By name. */
    List<TestFile> files(String epic);

    /** Adds or updates the file (its link kept) and replaces its cases, in one transaction; returns its id. */
    long upload(String epic, String name, int blocks, List<TestCase> cases, String by, String at);

    /** Deletes the files, their cases and their links, all or none. */
    void remove(List<Long> fileIds);

    /** Stores a phase without a Task or function. */
    void setPhase(long fileId, @Nullable String phase);

    /** Links the file to a Task of {@code phase} and clears its function; the phase stays when the Task is no longer tracked. */
    void setTask(long fileId, @Nullable String phase, @Nullable String taskKey, @Nullable String taskName);

    /** A link stored without its phase, as before the phase was kept with the Task. */
    default void setTask(long fileId, @Nullable String taskKey, @Nullable String taskName) {
        setTask(fileId, null, taskKey, taskName);
    }

    /** Keeps the phase of a file's tracked Task, leaving its Task and function; nothing when the file is no longer on that Task. */
    void rememberPhase(long fileId, String taskKey, String phase);

    /** Links the file to a function of its Task, or unlinks it with null; a function linked to another file is refused by the store. */
    void link(long fileId, @Nullable String functionName);

    /** The cases of every file of the anken, by file id, in sheet order. */
    Map<Long, List<TestCase>> cases(String epic);

    /** Cases for just the selected uploads of this anken. */
    Map<Long, List<TestCase>> casesForFiles(String epic, List<Long> ids);

    /** One upload's cases in source order. */
    List<TestCase> cases(String epic, long fileId);

    Map<String, String> ownConfigs(String epic);

    void saveOwnConfig(String epic, String name, String json, String by, String at);

    void deleteOwnConfig(String epic, String name);

    /** The stored shared configs by name. */
    Map<String, String> configs();

    void saveConfig(String name, String json, String by, String at);
}
