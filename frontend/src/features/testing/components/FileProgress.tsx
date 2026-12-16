import type { Schemas } from '../../../shared/api/types';
import { Button, Icon } from '../../../shared/ds';
import { toolIssue } from '../model/toolIssue';

const titles: Record<Schemas['RunView']['kind'], string> = {
  load: 'Loading test cases', check: 'Checking TOOL_DATA', create: 'Creating TOOL_DATA', update: 'Updating TOOL_DATA',
};
const states = {
  waiting: ['clock', 'Waiting'], working: ['refresh-cw', 'Working'], done: ['circle-check', 'Success'], failed: ['triangle-alert', 'Failed'],
} as const;

export function FileProgress({ run, busy, dismiss, update, checkable }: {
  run: Schemas['RunView']; busy: boolean; dismiss: () => void; update: (files: string[]) => void; checkable: string[];
}) {
  const finished = !run.running && run.kind !== 'load';
  const title = finished ? `${run.kind[0].toUpperCase()}${run.kind.slice(1)} TOOL_DATA` : titles[run.kind];
  const eligible = finished && !run.error && run.kind === 'check'
    ? run.files.filter((file) => file.can_update && checkable.includes(file.file)).map((file) => file.file) : [];
  return (
    <section className="card tc-progress" aria-label={title}>
      <div className="tc-progress-line" role="status">
        <span className="title">{title}</span>
        <span className="spacer" />
        <span>{finished && !run.error
          ? `${run.total} ${run.total === 1 ? 'file' : 'files'} · ${run.completed - run.failed} successful · ${run.failed} failed`
          : `${run.completed} / ${run.total} files · ${run.failed} failed`}</span>
      </div>
      <progress aria-label={title} value={run.completed} max={Math.max(run.total, 1)} />
      <ul>
        {run.files.map((file) => {
          const [icon, label] = states[file.state];
          const load = run.kind === 'load';
          return (
            <li key={file.file}>
              <div className="tc-progress-line" data-state={file.state}>
                <Icon name={icon} size={14} />
                <span>{file.file}</span>
                <span className="spacer" />
                <span className={file.state === 'failed' ? 'tc-error' : undefined}>
                  {load && file.state === 'done' ? 'Done' : label}
                  {load && file.issues.map((issue) => ` · ${toolIssue(issue)}`)}
                  {file.already_up_to_date && ' · Already up to date'}
                </span>
              </div>
              {!load && file.issues.map((issue, index) => <div className="tc-reason" key={index}>{toolIssue(issue)}</div>)}
            </li>
          );
        })}
      </ul>
      {finished && (
        <div className="tc-progress-line">
          <span className="spacer" />
          <Button appearance="subtle" size="sm" onClick={dismiss}>Dismiss</Button>
          {eligible.length > 0 && (
            <Button size="sm" disabled={busy} onClick={() => update(eligible)}>
              Update TOOL_DATA in {eligible.length} {eligible.length === 1 ? 'file' : 'files'}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
