import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useEffect, useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useCan } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon, TextField } from '../../../shared/ds';
import { relTime } from '../../../shared/format/dates';
import { readPref, writePref } from '../../../shared/state/prefs';
import { useToast } from '../../../shared/state/toast';
import { Menu, MenuItem } from '../../../shared/ui/Menu';
import { Loading, QueryError } from '../../../shared/ui/states';
import { useEscape } from '../../../shared/ui/useEscape';
import {
  functionsQuery, sourceQuery, summaryQuery, testingConfigQuery, useBrowse, useClear, useLinkFunction, useRemoveFile, useSetFolder,
  useTestingRun, useUpload,
} from '../api';
import { functionLabel, statusesOf, type StatusDef } from '../model/tone';
import { FileProgress } from './FileProgress';
import { FunctionPicker } from './FunctionPicker';
import { TestingHead, WithAnken } from './TestingTabs';

type FileRow = Schemas['FileRow'];
type ToolResult = Schemas['ToolDataResult'];
type ClearResult = Schemas['ClearResult'];

/** A preview waiting for Apply: TOOL_DATA to create or check, or results to clear. `at`: the file it opens under (null: above the table). */
type Preview =
  | { kind: 'tool'; at: string | null; files: string[]; results: ToolResult[] }
  | { kind: 'clear'; at: null; files: string[]; keep: string[]; results: ClearResult[] };

/** The last statuses kept by Clear results, in this browser. */
const KEEP_PREF = 'testing.keep';

/** In the folder now, so the workbook can be read and written. */
const inFolder = (f: FileRow) => f.state === 'new' || f.state === 'changed' || f.state === 'same';
const eligible = (f: FileRow) => inFolder(f) && !f.error;
/** Its results can be uploaded or cleared. */
const usable = (f: FileRow) => eligible(f) && f.has_tool_data;

function reportWrites(toast: ReturnType<typeof useToast>, what: string, results: { error?: string | null }[]) {
  const failed = results.filter((r) => r.error);
  const written = results.length - failed.length;
  const errors = failed.map((r) => r.error).join(' · ');
  if (!failed.length) toast(what, 'success');
  else if (!written) toast(errors, true);
  else toast(`${what} in ${written} file${written === 1 ? '' : 's'} · ${failed.length} failed: ${errors}`, true);
}

const STATES: Record<string, { label: (f: FileRow) => string; bg: string; fg: string; icon?: 'triangle-alert' | 'circle-check' }> = {
  new: { label: () => 'New', bg: 'var(--st-wip-bg)', fg: 'var(--text-heading)' },
  changed: { label: (f) => `Changed ${f.changed}`, bg: 'var(--hl-amber)', fg: 'var(--hl-amber-fg)' },
  same: { label: () => 'Up to date', bg: 'var(--hl-ok)', fg: 'var(--hl-ok-fg)', icon: 'circle-check' },
  missing: { label: () => 'Not in folder', bg: 'var(--surface-hover)', fg: 'var(--text-muted)' },
  error: { label: () => 'Error', bg: 'var(--hl-red)', fg: 'var(--hl-red-fg)', icon: 'triangle-alert' },
  uploaded: { label: () => 'On the server', bg: 'var(--surface-hover)', fg: 'var(--text-heading)' },
};

export function ToolPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/tool" title="Tool" />
      <WithAnken>{(epic) => <Tool key={epic} epic={epic} />}</WithAnken>
    </div>
  );
}

function Tool({ epic }: { epic: string }) {
  const write = useCan('testing', 'write');
  const src = useQuery(sourceQuery(epic));
  const fns = useQuery(functionsQuery(epic));
  const cfg = useQuery(testingConfigQuery);
  const summary = useQuery(summaryQuery(epic));
  if (src.isPending) return <Loading />;
  if (src.isError) return <QueryError error={src.error} />;
  return <ToolView epic={epic} view={src.data} functions={fns.data ?? []} phases={summary.data?.phases ?? []}
    statuses={statusesOf(cfg.data?.result_status)} write={write} />;
}

function ToolView({ epic, view, functions, phases, statuses, write }: {
  epic: string; view: Schemas['SourceView']; functions: Schemas['FunctionOption'][]; phases: string[]; statuses: StatusDef[]; write: boolean;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { run, current, start } = useTestingRun(epic, write);
  const setFolder = useSetFolder(epic);
  const upload = useUpload(epic);
  const link = useLinkFunction(epic);
  const remove = useRemoveFile(epic);
  const [picked, setPicked] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [clearing, setClearing] = useState(false);
  const [removing, setRemoving] = useState<FileRow | null>(null);
  const files = view.files;
  // the declared phases in their order, any other phase of a file after them, then *No phase* (spec 2026-12-13, rule 10)
  const order = [...new Set([...phases, ...files.map((f) => f.phase).filter((p): p is string => !!p).sort()])];
  const groups = [...order, null].map((phase) => ({ phase, files: files.filter((f) => (f.phase ?? null) === phase) })).filter((g) => g.files.length);
  const selectable = files.filter(eligible).map((f) => f.name);
  const selected = picked.filter((name) => selectable.includes(name));
  const targets = files.filter((f) => eligible(f) && (!selected.length || selected.includes(f.name)));
  const chosen = targets.filter(usable).map((f) => f.name);
  const missing = targets.filter((f) => !f.has_tool_data).map((f) => f.name);
  const check = files.filter(usable).map((f) => f.name);
  const lastUpload = files.filter((f) => f.uploaded_at).sort((a, b) => (b.uploaded_at ?? '').localeCompare(a.uploaded_at ?? ''))[0];
  const fail = (e: unknown) => toast(errorMessage(e), true);
  const busy = !!run?.running || start.isPending || setFolder.isPending || upload.isPending || (write && current.isPending);
  const refresh = () => qc.invalidateQueries({ queryKey: sourceQuery(epic).queryKey });
  const load = async (path: string) => {
    if (path !== (view.path ?? '')) await setFolder.mutateAsync(path);
    await start.mutateAsync(undefined);
  };
  const previewTool = (names: string[], at: string | null) => {
    if (names.length && !busy) void start.mutateAsync({ files: names, apply: false, at }).catch(fail);
  };
  const applyTool = (names: string[]) => {
    if (names.length && !busy) void start.mutateAsync({ files: names, apply: true }).catch(fail);
  };
  useEffect(() => {
    if (!run || current.isFetching || current.isError) return;
    const seen = `testing.seen.${epic}`;
    if (run.running) {
      sessionStorage.setItem(seen, run.run_id);
      setClearing(false);
      setPreview(null);
      return;
    }
    const handled = `testing.handled.${epic}`;
    if (sessionStorage.getItem(handled) === run.run_id) return;
    sessionStorage.setItem(handled, run.run_id);
    // The server retains the last run for every writer. Only report work this tab followed.
    if (sessionStorage.getItem(seen) !== run.run_id) return;
    if (run.error) toast(run.error, true);
    if (run.kind === 'load' || run.kind === 'write') {
      setPreview(null);
      if (run.kind === 'write' && !run.error) reportWrites(toast, 'TOOL_DATA written', run.files);
      void qc.invalidateQueries({ queryKey: sourceQuery(epic).queryKey });
    } else if (!run.error) {
      const names = run.files.map((f) => f.file);
      const inline = sessionStorage.getItem(`testing.inline.${epic}`) === run.run_id;
      setPreview({ kind: 'tool', at: inline ? names[0] : null, files: names, results: run.results });
    }
  }, [run, current.isFetching, current.isError, epic, qc, toast]);

  const panel = preview && !run?.running && (
    <PreviewPanel epic={epic} preview={preview} close={() => setPreview(null)} applyTool={applyTool} blocked={busy}
      applied={() => { setPreview(null); void refresh(); }} />
  );
  return (
    <>
      <SourceCard view={view} write={write} busy={busy} load={load} />
      {write && current.isError && <QueryError error={current.error} />}
      {run && (run.running || run.failed > 0) && <FileProgress run={run} />}
      <section className="card" aria-label="Test case files" style={{ minWidth: 0 }}>
        <div className="tc-bar">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span className="title">Files</span>
            <span className="eyebrow">
              {files.length} file{files.length === 1 ? '' : 's'}
              {lastUpload ? ` · last upload by ${lastUpload.uploaded_by ?? 'someone'}, ${relTime(lastUpload.uploaded_at)}` : ' · nothing uploaded yet'}
            </span>
          </div>
          <span className="spacer" />
          {write && (
            <>
              <Button appearance="secondary" size="sm" iconBefore="file-check" disabled={busy || !missing.length}
                onClick={() => previewTool(missing, null)}>
                Create TOOL_DATA{missing.length > 0 && <> in {selected.length ? `${missing.length} selected` : `all ${missing.length} missing`} {missing.length === 1 ? 'file' : 'files'}</>}
              </Button>
              <Button appearance="subtle" size="sm" iconBefore="scan-search" disabled={busy || !check.length}
                onClick={() => previewTool(check, null)}>
                Check TOOL_DATA in all
              </Button>
              <Button appearance="secondary" size="sm" iconBefore="eraser" disabled={busy || !chosen.length} aria-expanded={clearing}
                onClick={() => { setClearing((c) => !c); setPreview(null); }}>
                Clear results…
              </Button>
              <Button size="sm" iconBefore="upload-cloud" disabled={busy || !chosen.length}
                onClick={() => upload.mutateAsync(selected.length ? chosen : []).then(() => { setPicked([]); toast('Results uploaded', 'success'); }, fail)}>
                {selected.length ? `Upload ${chosen.length} file${chosen.length === 1 ? '' : 's'}` : 'Upload all results'}
              </Button>
            </>
          )}
        </div>
        {clearing && chosen.length > 0 && !busy && (
          <ClearPanel epic={epic} statuses={statuses} files={chosen} close={() => setClearing(false)}
            onPreview={(p) => { setClearing(false); setPreview(p); }} />
        )}
        {preview?.at == null && panel}
        <div style={{ overflowX: 'auto' }}>
          <table className="tc-table">
            <thead>
              <tr>
                {write && (
                  <th style={{ width: 36 }}>
                    <input type="checkbox" aria-label="Select every file" disabled={!selectable.length}
                      checked={selectable.length > 0 && selected.length === selectable.length}
                      onChange={(e) => setPicked(e.target.checked ? selectable : [])} />
                  </th>
                )}
                <th>File</th><th style={{ width: '30%' }}>Function</th><th className="num">Cases</th><th>TOOL_DATA</th><th>State</th>
                {write && <th style={{ width: 44 }}><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.phase ?? ''}>
                  <tr className="tc-phase">
                    <td colSpan={write ? 7 : 5}>
                      {g.phase ?? 'No phase'}{' '}
                      <span className="eyebrow" style={{ fontWeight: 400, marginLeft: 4 }}>
                        · {g.files.length} file{g.files.length === 1 ? '' : 's'}{g.phase == null ? ' · not linked to the function of an Execute Task' : ''}
                      </span>
                    </td>
                  </tr>
              {g.files.map((f) => (
                <Fragment key={f.name}>
                  <tr>
                    {write && (
                      <td>
                        <input type="checkbox" aria-label={`Select ${f.name}`} disabled={!eligible(f)} checked={selected.includes(f.name)}
                          onChange={(e) => setPicked((p) => (e.target.checked ? [...p, f.name] : p.filter((n) => n !== f.name)))} />
                      </td>
                    )}
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span className="heading" style={{ overflowWrap: 'anywhere', fontWeight: 600 }}>{f.name}</span>
                        {f.error && <span style={{ fontSize: 12, color: 'var(--hl-red-fg)' }}>{f.error}</span>}
                        {f.uploaded_at && <span className="eyebrow">Uploaded by {f.uploaded_by ?? 'someone'}, {relTime(f.uploaded_at)}</span>}
                      </div>
                    </td>
                    <td style={{ maxWidth: 0 }}>
                      <FunctionPicker file={f} functions={functions} editable={write} busy={link.isPending}
                        onPick={(task, fn) => { if (f.id != null) link.mutateAsync({ id: f.id, task, fn }).catch(fail); }} />
                      {write && !f.task && f.suggestion && (
                        <Suggestion file={f} suggestion={f.suggestion} busy={link.isPending}
                          onLink={(s) => { if (f.id != null) link.mutateAsync({ id: f.id, task: s.task, fn: s.function }).catch(fail); }} />
                      )}
                    </td>
                    <td className="num mono">{f.cases}</td>
                    <td>
                      {f.has_tool_data || f.blocks > 0
                        ? <span>{f.blocks} block{f.blocks === 1 ? '' : 's'}</span>
                        : <span className="tc-chip" style={{ background: 'var(--hl-amber)', color: 'var(--hl-amber-fg)' }}><Icon name="triangle-alert" size={12} />Missing</span>}
                    </td>
                    <td><StateChip f={f} /></td>
                    {write && (
                      <td>
                        <RowMenu f={f} busy={busy}
                          tool={() => void previewTool([f.name], f.name)}
                          clear={() => { setPicked([f.name]); setPreview(null); setClearing(true); }}
                          remove={() => setRemoving(f)} />
                      </td>
                    )}
                  </tr>
                  {preview?.at === f.name && (
                    <tr className="tc-preview-row">
                      <td colSpan={write ? 7 : 5}>
                        {panel}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          {!files.length && (
            <div className="empty-row">
              {!view.path ? 'Pick the folder of this anken’s test case files, then Load.'
                : !view.loaded_at ? 'Load the folder to read its test case files.'
                  : 'No .xlsx file in the folder yet. Load it again after adding test case files.'}
            </div>
          )}
        </div>
      </section>
      {removing && (
        <RemoveDialog f={removing} busy={remove.isPending} close={() => setRemoving(null)}
          confirm={() => { if (removing.id != null) void remove.mutateAsync(removing.id).then(() => { setRemoving(null); toast(`${removing.name} removed`, 'success'); }, fail); }} />
      )}
    </>
  );
}

/** The folder of this anken's test case files on this machine, and Load (it reads every workbook; nothing is sent yet). */
function SourceCard({ view, write, busy, load }: {
  view: Schemas['SourceView']; write: boolean; busy: boolean; load: (path: string) => Promise<void>;
}) {
  const toast = useToast();
  const [path, setPath] = useState(view.path ?? '');
  const browse = useBrowse();
  const run = () => load(path.trim()).catch((e: unknown) => toast(errorMessage(e), true));
  return (
    <section className="card" aria-label="Source" style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      {write ? (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <TextField label="Test case folder" mono value={path} onChange={setPath} placeholder="/path/to/the/folder" style={{ flex: 1, minWidth: 260 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void run(); }} />
          <Button appearance="secondary" iconBefore="folder-open" disabled={busy || browse.isPending}
            onClick={() => browse.mutateAsync(path || null).then((r) => { if (r.path) setPath(r.path); }, (e: unknown) => toast(errorMessage(e), true))}>
            Browse
          </Button>
          <Button iconBefore="refresh-cw" disabled={busy || !path.trim()} onClick={() => void run()}>Load</Button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="eyebrow">Test case folder</span>
          <span className="mono heading" style={{ overflowWrap: 'anywhere' }}>{view.path ?? 'Not set'}</span>
        </div>
      )}
      <span className="eyebrow">
        {view.loaded_at ? `Loaded ${relTime(view.loaded_at)}: results are on this page only until they are uploaded` : 'Not loaded since Team Tracker started'}
      </span>
    </section>
  );
}

function StateChip({ f }: { f: FileRow }) {
  const s = STATES[f.state] ?? STATES.uploaded;
  return (
    <span className="tc-chip" style={{ background: s.bg, color: s.fg }} title={f.error ?? undefined}>
      {s.icon && <Icon name={s.icon} size={12} />}{s.label(f)}
    </span>
  );
}

function RowMenu({ f, busy, tool, clear, remove }: { f: FileRow; busy: boolean; tool: () => void; clear: () => void; remove: () => void }) {
  const canTool = inFolder(f) && !f.error;
  const canRemove = f.state === 'missing' && f.id != null;
  if (!canTool && !canRemove) return null;
  if (busy && canTool) return <button className="tt-menu-btn" aria-label={`Actions for ${f.name}`} disabled><Icon name="ellipsis" size={16} /></button>;
  return (
    <Menu label={`Actions for ${f.name}`} button={<Icon name="ellipsis" size={16} />}>
      {(close) => (
        <>
          {canTool && (
            <>
              <MenuItem onSelect={() => { close(); tool(); }}>
                <Icon name="file-check" size={14} />{f.has_tool_data ? 'Check TOOL_DATA' : 'Create TOOL_DATA'}
              </MenuItem>
              {usable(f) && <MenuItem onSelect={() => { close(); clear(); }}><Icon name="eraser" size={14} />Clear results</MenuItem>}
            </>
          )}
          {canRemove && <MenuItem onSelect={() => { close(); remove(); }}><Icon name="trash-2" size={14} />Remove</MenuItem>}
        </>
      )}
    </Menu>
  );
}

/** Which results Clear results keeps: the last pick in this browser, else Cancel. */
function initialKeep(statuses: StatusDef[]): string[] {
  try {
    const stored = JSON.parse(readPref(KEEP_PREF) ?? 'null') as unknown;
    if (Array.isArray(stored)) return stored.filter((k): k is string => typeof k === 'string');
  } catch { /* fall back to the default */ }
  return statuses.some((s) => s.key === 'Cancel') ? ['Cancel'] : [];
}

function ClearPanel({ epic, statuses, files, close, onPreview }: {
  epic: string; statuses: StatusDef[]; files: string[]; close: () => void; onPreview: (p: Preview) => void;
}) {
  const toast = useToast();
  const clear = useClear(epic);
  const options = statuses.filter((s) => !s.empty);
  const [keep, setKeep] = useState<string[]>(() => initialKeep(statuses));
  const ordered = options.map((s) => s.key).filter((k) => keep.includes(k));
  const run = () => {
    writePref(KEEP_PREF, JSON.stringify(ordered));
    clear.mutateAsync({ files, keep: ordered, apply: false })
      .then((results) => onPreview({ kind: 'clear', at: null, files, keep: ordered, results }), (e: unknown) => toast(errorMessage(e), true));
  };
  return (
    <div className="tc-panel">
      <div className="title" style={{ fontSize: 13 }}>Clear results of {files.length === 1 ? files[0] : `${files.length} files`}</div>
      <div role="group" aria-label="Keep these results" className="tc-keep">
        <span className="eyebrow" style={{ width: '100%' }}>Keep these results (statuses stay as they are)</span>
        {options.map((s) => (
          <label key={s.key} className="tc-check">
            <input type="checkbox" checked={keep.includes(s.key)}
              onChange={(e) => setKeep((k) => (e.target.checked ? [...k, s.key] : k.filter((x) => x !== s.key)))} />
            {s.label}
          </label>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button appearance="subtle" size="sm" onClick={close}>Cancel</Button>
        <Button size="sm" disabled={clear.isPending} onClick={run}>Preview</Button>
      </div>
    </div>
  );
}

/** What Apply would write, read from the workbooks; nothing is written until Apply. */
function PreviewPanel({ epic, preview, close, applied, applyTool, blocked }: {
  epic: string; preview: Preview; close: () => void; applied: () => void; applyTool: (files: string[]) => void; blocked: boolean;
}) {
  const toast = useToast();
  const clear = useClear(epic);
  const busy = blocked || clear.isPending;
  const title = preview.kind === 'clear' ? 'Clear results'
    : `${preview.results[0]?.action === 'create' ? 'Create' : 'Check'} TOOL_DATA${preview.at ? ` · ${preview.at}` : ''}`;
  const toApply = preview.kind === 'clear'
    ? preview.results.filter((r) => !r.error && r.rows > 0).map((r) => r.file)
    : preview.results.filter((r) => !r.error && r.changes).map((r) => r.file);
  const apply = () => {
    if (!toApply.length || busy) return;
    if (preview.kind === 'tool') return applyTool(toApply);
    clear.mutateAsync({ files: toApply, keep: preview.keep, apply: true }).then((results) => {
      reportWrites(toast, 'Results cleared', results);
      applied();
    }, (e: unknown) => toast(errorMessage(e), true));
  };
  return (
    <section className="tc-panel" aria-label={title}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span className="title" style={{ fontSize: 13 }}>{title}</span>
        <span className="eyebrow">{toApply.length ? 'Nothing is written until Apply' : 'Nothing to write'}</span>
      </div>
      {preview.kind === 'clear'
        ? preview.results.map((r) => <ClearLines key={r.file} r={r} />)
        : preview.results.map((r) => <ToolLines key={r.file} r={r} named={preview.at == null} />)}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button appearance="subtle" size="sm" onClick={close}>Discard</Button>
        <Button size="sm" disabled={!toApply.length || busy} onClick={apply}>Apply</Button>
      </div>
    </section>
  );
}

function ToolLines({ r, named }: { r: ToolResult; named: boolean }) {
  if (r.error) return <div className="tc-error"><Icon name="triangle-alert" size={14} />{named ? `${r.file}: ` : ''}{r.error}</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {named && <span className="heading" style={{ fontWeight: 600 }}>{r.file} · {r.action === 'create' ? 'TOOL_DATA to create' : r.changes ? 'TOOL_DATA differs' : 'TOOL_DATA matches'}</span>}
      {r.action === 'check' && r.diff.length > 0 && (
        <ul className="tc-diff">
          {r.diff.map((d) => (
            <li key={`${d.sheet}|${d.device}|${d.kind}`}>
              <b>{d.kind === 'added' ? 'New block' : d.kind === 'removed' ? 'Block gone' : 'Changed'}</b> {d.sheet} · {d.device}
              {d.fields.length > 0 && <span className="muted"> ({d.fields.join(', ')})</span>}
            </li>
          ))}
        </ul>
      )}
      {(r.action === 'create' || r.changes) && r.detected.length > 0 && (
        <table className="tc-table tc-mini">
          <thead><tr><th>Sheet</th><th>Device</th><th>Rows</th><th>No.</th><th>Scope</th><th>Result</th><th>Date</th><th>PIC</th><th>Ticket</th><th>Note</th></tr></thead>
          <tbody>
            {r.detected.map((b) => (
              <tr key={`${b.sheet}|${b.device}`}>
                <td>{b.sheet}</td><td>{b.device}</td><td className="mono">{`${b.start_row}–${b.end_row}`}</td>
                {[b.test_no_col, b.scope_col, b.result_col, b.test_date_col, b.pic_col, b.ticket_id_col, b.note_col].map((c, i) => (
                  <td key={i} className="mono">{c || '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.action === 'check' && !r.changes && !named && <span className="muted">TOOL_DATA matches the sheets.</span>}
    </div>
  );
}

function ClearLines({ r }: { r: ClearResult }) {
  if (r.error) return <div className="tc-error"><Icon name="triangle-alert" size={14} />{r.file}: {r.error}</div>;
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
      <span className="heading" style={{ fontWeight: 600 }}>{r.file}</span>
      <span className="muted">{r.blocks.map((b) => `${b.sheet} · ${b.device} ${b.rows}`).join(', ') || 'no results to clear'}</span>
      <span className="spacer" />
      <b className="mono">{r.rows} rows</b>
    </div>
  );
}

function RemoveDialog({ f, busy, close, confirm }: { f: FileRow; busy: boolean; close: () => void; confirm: () => void }) {
  useEscape(close, !busy);
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={`Remove ${f.name}`} onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px,100%)' }}>
        <div className="dialog-title">Remove {f.name}</div>
        <p style={{ margin: 0 }}>
          The file is no longer in the folder. Removing it deletes its uploaded results{f.function ? ` and its link to ${f.function}` : ''} from
          Team Tracker. The workbook itself is not touched.
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button disabled={busy} onClick={confirm}>Remove</Button>
        </div>
      </div>
    </div>
  );
}

/** The Execute function the file name suggests (spec 2026-12-13, rule 6): the PIM confirms it with Link, or picks another. */
function Suggestion({ file, suggestion, busy, onLink }: {
  file: FileRow; suggestion: Schemas['Suggestion']; busy: boolean; onLink: (s: Schemas['Suggestion']) => void;
}) {
  const label = functionLabel(suggestion.task, suggestion.function);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, minWidth: 0 }}>
      <span className="eyebrow" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>Suggested: {label}</span>
      <Button appearance="subtle" size="sm" iconBefore="link" aria-label={`Link ${file.name} to ${label}`} disabled={file.id == null || busy}
        title={file.id == null ? 'Upload the file first' : undefined} onClick={() => onLink(suggestion)}>
        Link
      </Button>
    </div>
  );
}
