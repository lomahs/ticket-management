import { useState } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon } from '../../../shared/ds';
import { toolIssue } from '../model/toolIssue';
import { sheetErrors, SheetReports } from './SheetReports';

type Run = Schemas['RunView'];
const titles = {
  load: 'Loading test cases', check: 'Checking TOOL_DATA', create: 'Creating TOOL_DATA', update: 'Updating TOOL_DATA',
};
const operations = { load: 'Load', check: 'Check', create: 'Create', update: 'Update' };

export function FileProgress({ run, inFolder, busy, dismiss, update, updates, viewFailures }: {
  run: Run; inFolder: boolean; busy: boolean; dismiss: () => void; update: () => void; updates: number; viewFailures: () => void;
}) {
  const title = run.running ? titles[run.kind] : run.kind === 'load' ? 'Load' : `${operations[run.kind]} TOOL_DATA`;
  const failed = !!run.error || run.failed > 0;
  return (
    <section className="tc-progress" aria-label={title} data-failed={failed}>
      <Icon name={failed ? 'triangle-alert' : run.running ? 'refresh-cw' : 'circle-check'} size={16} />
      <div role="status">
        <b>{title}</b> · <span>{run.running || run.error || run.kind === 'load'
          ? `${run.completed} / ${run.total} files · ${run.failed} failed`
          : `${run.total} ${run.total === 1 ? 'file' : 'files'} · ${run.completed - run.failed} successful · ${run.failed} failed`}</span>
        {run.error ? ` · ${run.error}` : !run.running && failed && inFolder && '. Each error is on its file below.'}
      </div>
      {run.running && <progress aria-label={title} value={run.completed} max={Math.max(run.total, 1)} />}
      <span className="spacer" />
      {updates > 0 && (
        <Button size="sm" disabled={busy} onClick={update}>
          Update TOOL_DATA in {updates} {updates === 1 ? 'file' : 'files'}
        </Button>
      )}
      {!run.running && <>
        {run.failed > 0 && <Button appearance="link" size="sm" onClick={viewFailures}>View failures</Button>}
        <Button appearance="link" size="sm" onClick={dismiss}>Dismiss</Button>
      </>}
    </section>
  );
}

export function FileIssues({ result, error, kind, busy, canConfigure, onForce }: {
  canConfigure: boolean;
  result?: Schemas['FileProgress']; error?: string | null; kind?: Run['kind']; busy: boolean;
  onForce?: (operation: 'create' | 'update') => void;
}) {
  const [open, setOpen] = useState(false);
  const sheets = result?.sheets ?? [];
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const noSheet = result?.issues.find((issue) => issue.code === 'NO_TEST_SHEET');
  if (result?.state === 'failed' && (sheets.length || noSheet)) {
    const errors = sheets.reduce((n, r) => n + sheetErrors(r), 0);
    const onlyWrongOrder = result.issues.length > 0 && result.issues.every((issue) => issue.code === 'RESULT_COLUMNS_ORDER');
    const force = onlyWrongOrder && onForce && (kind === 'create' || kind === 'update')
      ? { operation: kind, busy, submit: () => onForce(kind) } as const : undefined;
    return (
      <div className="tc-file-issue">
        {noSheet ? <span>1 workbook error</span> : (
          <span>{sheets.length} {sheets.length === 1 ? 'sheet' : 'sheets'} with errors · {errors} {errors === 1 ? 'error' : 'errors'}</span>
        )}{' '}
        <button type="button" className="tc-issue-toggle" aria-haspopup="dialog" onClick={(e) => setTrigger(e.currentTarget)}>Details</button>
        {trigger && <SheetReports file={result.file} sheets={sheets} noSheet={noSheet} trigger={trigger}
          force={force} close={() => setTrigger(null)} />}
      </div>
    );
  }
  const messages = result?.issues.map((issue) => toolIssue(issue, canConfigure)).filter((message) => message !== error) ?? [];
  const first = messages[0];
  const truncated = first?.length > 90;
  if (!error && !first) return null;
  return (
    <div className="tc-file-issue">
      {error && <div>{error}</div>}
      {first && <>
        <span>{!open && truncated ? first.slice(0, 90) + '…' : first}</span>{' '}
        {open && messages.length > 1 && <ul>{messages.slice(1).map((message, i) => <li key={i}>{message}</li>)}</ul>}
        {(truncated || messages.length > 1) && (
          <button type="button" className="tc-issue-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : messages.length > 1 ? `Show all ${messages.length} issues` : 'Details'}
          </button>
        )}
      </>}
    </div>
  );
}
