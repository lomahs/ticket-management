import type { Schemas } from '../../../shared/api/types';
import { functionLabel, taskLabel } from '../model/tone';

const value = (task: string | null, fn: string | null) => (task && fn ? JSON.stringify([task, fn]) : '');

/**
 * The function a test case file belongs to (one function ↔ one file): the functions of the anken's Detail plan, grouped by
 * Task; a function linked to another file cannot be picked. A file not on the server yet cannot be linked. Read-only: the name.
 */
export function FunctionPicker({ file, functions, editable, busy, onPick }: {
  file: Schemas['FileRow']; functions: Schemas['FunctionOption'][]; editable: boolean; busy?: boolean;
  onPick: (task: string | null, fn: string | null) => void;
}) {
  const current = file.task && file.function ? functionLabel(file.task, file.function) : null;
  if (!editable) return current ? <span className="ellipsis heading" title={current}>{current}</span> : <span className="muted">Not linked</span>;
  const tasks = [...new Set(functions.map((f) => f.task))];
  return (
    <select className="tc-select" aria-label={`Function of ${file.name}`} value={value(file.task, file.function)} disabled={file.id == null || busy}
      title={file.id == null ? 'Upload the file first' : current ?? 'Not linked'}
      onChange={(e) => {
        const [task, fn] = e.target.value ? (JSON.parse(e.target.value) as [string, string]) : [null, null];
        onPick(task, fn);
      }}>
      <option value="">Not linked</option>
      {tasks.map((t) => (
        <optgroup key={t} label={taskLabel(t)}>
          {functions.filter((f) => f.task === t).map((f) => (
            <option key={f.function} value={value(f.task, f.function)} disabled={f.file_id != null && f.file_id !== file.id}>
              {functionLabel(f.task, f.function)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
