import type { Schemas } from '../../../shared/api/types';
import { Icon } from '../../../shared/ds';

const titles: Record<string, string> = {
  load: 'Loading test cases', check: 'Checking TOOL_DATA', create: 'Creating TOOL_DATA', write: 'Writing TOOL_DATA',
};
const states = {
  waiting: ['clock', 'Waiting'], working: ['refresh-cw', 'Working'], done: ['circle-check', 'Done'], failed: ['triangle-alert', 'Failed'],
} as const;

export function FileProgress({ run }: { run: Schemas['RunView'] }) {
  const title = titles[run.kind];
  return (
    <section className="card tc-progress" aria-label={title}>
      <div className="tc-progress-line">
        <span className="title" role="status">{title}</span>
        <span className="spacer" />
        <span>{run.completed} / {run.total} files · {run.failed} failed</span>
      </div>
      <progress aria-label={title} value={run.completed} max={Math.max(run.total, 1)} />
      <ul>
        {run.files.map((file) => {
          const [icon, label] = states[file.state as keyof typeof states];
          return (
            <li key={file.file} className="tc-progress-line" data-state={file.state}>
              <Icon name={icon} size={14} />
              <span>{file.file}</span>
              <span className="spacer" />
              <span className={file.error ? 'tc-error' : undefined}>{label}{file.error && ` · ${file.error}`}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
