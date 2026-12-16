import type { Schemas } from '../../../shared/api/types';
import { IconButton } from '../../../shared/ds';
import { functionLabel, taskLabel } from '../model/tone';

const value = (task: string | null, fn: string | null) => (task && fn ? JSON.stringify([task, fn]) : '');

/**
 * The function a test case file belongs to (one function ↔ one file): the functions of the anken's Detail plan, grouped by
 * Task; a function linked to another file cannot be picked. A file not on the server yet cannot be linked.
 */
export function FunctionPicker({ file, functions, busy, onPick, close }: {
  file: Schemas['FileRow']; functions: Schemas['FunctionOption'][]; busy: boolean; close: () => void;
  onPick: (task: string | null, fn: string | null) => void;
}) {
  const current = file.task && file.function ? functionLabel(file.task, file.function) : null;
  const tasks = [...new Set(functions.map((f) => f.task))];
  return (
    <div className="tc-tool-line">
      <select autoFocus className="tc-select" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
        aria-label={`Function of ${file.name}`} value={value(file.task, file.function)} disabled={file.id == null || busy}
        title={file.id == null ? 'Upload the file first' : current ?? 'Not linked'}
        onChange={(e) => {
          const [task, fn] = e.target.value ? (JSON.parse(e.target.value) as [string, string]) : [null, null];
          onPick(task, fn);
          close();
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
      <IconButton size="sm" icon="x" label="Close function picker" onClick={close} />
    </div>
  );
}
