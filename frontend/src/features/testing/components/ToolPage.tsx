import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useMe } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Icon, IconButton, TextField, type IconName } from '../../../shared/ds';
import { relTime } from '../../../shared/format/dates';
import { readPref, writePref } from '../../../shared/state/prefs';
import { useToast } from '../../../shared/state/toast';
import { Seg } from '../../../shared/ui/bits';
import { Menu, MenuItem } from '../../../shared/ui/Menu';
import { Loading, QueryError } from '../../../shared/ui/states';
import { useEscape } from '../../../shared/ui/useEscape';
import { testingAccess } from '../access';
import {
  sourceQuery, tasksQuery, testingConfigQuery, useAutoLink, useBrowse, useClear, useLinkFunction, useRemoveFile,
  useSetFolder, useSetManageScope, useSetPhase, useSetTask, useTestingRun, useTrackFile, useUntrackFile, useUpload,
} from '../api';
import { cancelKeys, functionLabel, statusesOf, type StatusDef } from '../model/tone';
import { FileIssues, FileProgress } from './FileProgress';
import { BulkLinks, LinkPicker, UploadQuestion } from './LinkPicker';
import { TestingHead, WithAnken } from './TestingTabs';

type FileRow = Schemas['FileRow'];
type ClearResult = Schemas['ClearResult'];

type Preview = { keep: string[]; results: ClearResult[] };

/** The last statuses kept by Clear results, in this browser. */
const KEEP_PREF = 'testing.keep';

/** In the folder now, so the workbook can be read and written. */
const inFolder = (f: FileRow) => f.state === 'duplicate' || f.state === 'new' || f.state === 'changed' || f.state === 'same';
const eligible = (f: FileRow) => inFolder(f) && !f.error;
const selectableFile = (f: FileRow) => eligible(f) || (f.id != null && f.state !== 'untracked');
/** Its results can be uploaded or cleared. */
const usable = (f: FileRow) => eligible(f) && f.has_tool_data;
/** An empty Scope mapping can be repaired by Check and Update before uploading. */
const checkable = (f: FileRow) => usable(f) || (f.state === 'error' && f.has_tool_data);

const primary = (f: FileRow) => f.state !== 'duplicate';

/** Use the counted path's position and phase even when a filter hides that row. */
function groupFiles(files: FileRow[], visible: FileRow[], phases: string[]) {
  const batches = new Map<string, FileRow[]>();
  for (const file of visible) {
    const key = file.counted_file ?? file.name;
    const batch = batches.get(key) ?? [];
    if (file.name === key) batch.unshift(file);
    else batch.push(file);
    batches.set(key, batch);
  }
  const byPhase = new Map<string | null, FileRow[]>();
  for (const file of files) {
    const batch = batches.get(file.name);
    if (!batch) continue;
    const group = byPhase.get(file.phase) ?? [];
    group.push(...batch);
    byPhase.set(file.phase, group);
  }
  const order = new Set([...phases, ...[...byPhase.keys()].filter((p): p is string => !!p).sort(), null]);
  return [...order].map((phase) => ({ phase, files: byPhase.get(phase) ?? [] })).filter((g) => g.files.length);
}

const fold = (text: string) => text.normalize('NFC').toLowerCase();
const matches = (f: FileRow, query: string) => !query || [f.name, f.task, f.task_key, f.function, f.phase]
  .some((field) => field && fold(field).includes(query));
const examples = (items: string[]) => [...items.slice(0, 3), ...(items.length > 3 ? [`and ${items.length - 3} more`] : [])].join(' · ');

function reportWrites(toast: ReturnType<typeof useToast>, what: string, results: { error?: string | null }[]) {
  const failed = results.filter((r) => r.error);
  const written = results.length - failed.length;
  const errors = examples(failed.map((r) => r.error ?? ''));
  if (!failed.length) toast(what, 'success');
  else if (!written) toast(errors, true);
  else toast(`${what} in ${written} file${written === 1 ? '' : 's'} · ${failed.length} failed: ${errors}`, true);
}

type Run = Schemas['RunView'];
type Result = Schemas['FileProgress'];
type View = 'folder' | 'missing' | 'untracked';
const route = getRouteApi('/app/testing/tool');
const needsTool = (f: FileRow) => eligible(f) && !f.has_tool_data;
const needsLink = (f: FileRow) => f.id != null && !f.function;
const fileCount = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

function nextSteps(files: FileRow[], results: Map<string, Result>, updates: string[]) {
  const create = files.filter(needsTool).length;
  const upload = files.filter((f) => usable(f) && primary(f) && f.state !== 'same').length;
  const link = files.filter(needsLink).length;
  const errors = files.filter((f) => !updates.includes(f.name)
    && (f.error || f.state === 'error' || results.get(f.name)?.state === 'failed')).length;
  return [
    create && `${fileCount(create)} ${create === 1 ? 'needs' : 'need'} TOOL_DATA`,
    upload && `${fileCount(upload)} ${upload === 1 ? 'has' : 'have'} results to upload`,
    link && `${link} to link to a function`,
    updates.length && `${updates.length} to update`,
    errors && `${fileCount(errors)} with errors`,
  ].filter(Boolean).join(' · ') || 'Every file is up to date.';
}

export function ToolPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/tool" title="Tool" />
      <WithAnken>{(epic) => <Tool key={epic} epic={epic} />}</WithAnken>
    </div>
  );
}

function Tool({ epic }: { epic: string }) {
  const { tool: write, config } = testingAccess(useMe().data);
  const src = useQuery(sourceQuery(epic));
  const tasks = useQuery(tasksQuery(epic));
  const cfg = useQuery(testingConfigQuery);
  // The link pickers name each file's Task from /tasks: wait for it rather than show every Task as unavailable.
  if (src.isPending || (write && tasks.isPending)) return <Loading />;
  if (src.isError) return <QueryError error={src.error} />;
  return <>
    {write && cfg.isError && <QueryError error={cfg.error} />}
    {write && tasks.isError && <QueryError error={tasks.error} />}
    <ToolView epic={epic} view={src.data} tasks={tasks.data ?? []} phases={src.data.phases}
      statuses={cfg.isSuccess ? statusesOf(cfg.data.result_status) : []} write={write} canConfigure={config} />
  </>;
}

/** What Auto-detect did, in one line: how many files it linked, and why each other one was left. */
function autoLinkMessage(results: Schemas['AutoLink'][]) {
  const linked = results.filter((r) => r.outcome === 'linked').length;
  if (linked === results.length) return `Linked ${fileCount(linked)} to ${linked === 1 ? 'its function' : 'their functions'}`;
  const why: Record<string, (r: Schemas['AutoLink']) => string> = {
    none: () => 'no function matches',
    several: () => 'several functions match',
    taken: (r) => `${r.function} is linked to another file`,
    no_task: () => 'no Task linked',
    already: () => 'a function is linked already',
  };
  return [`Linked ${linked} of ${fileCount(results.length)}`,
    examples(results.filter((r) => r.outcome !== 'linked').map((r) => `${r.file}: ${why[r.outcome]?.(r) ?? r.outcome}`))].join(' · ');
}

function ToolView({ epic, view, tasks, phases, statuses, write, canConfigure }: {
  epic: string; view: Schemas['SourceView']; tasks: Schemas['ExecuteTask'][]; phases: string[]; statuses: StatusDef[]; write: boolean; canConfigure: boolean;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { run, current, start } = useTestingRun(epic, write);
  const setFolder = useSetFolder(epic);
  const setManageScope = useSetManageScope(epic);
  const upload = useUpload(epic);
  const link = useLinkFunction(epic);
  const setPhase = useSetPhase(epic);
  const setTask = useSetTask(epic);
  const autoLink = useAutoLink(epic);
  /** Only the uploads from the most recent operation. */
  const [asking, setAsking] = useState<number[] | null>(null);
  const remove = useRemoveFile(epic);
  const untrack = useUntrackFile(epic);
  const track = useTrackFile(epic);
  const [picked, setPicked] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const resultKey = `testing.result.${epic}`;
  const [resultId, setResultId] = useState(() => sessionStorage.getItem(resultKey));
  const dismissResult = () => {
    sessionStorage.removeItem(resultKey);
    setResultId(null);
  };
  const [clearing, setClearing] = useState<{ file?: string } | null>(null);
  const [removing, setRemoving] = useState<FileRow | null>(null);
  const [dismissedLoad, setDismissedLoad] = useState<string>();
  const files = view.files;
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const loaded = !!view.loaded_at;
  const tab = loaded ? search.view ?? 'folder' : 'folder';
  const attention = loaded && tab === 'folder' && !!search.attention;
  const show = (next: View, filter = false) => void navigate({
    search: (prev) => ({ ...prev, view: next === 'folder' ? undefined : next, attention: filter || undefined }),
    resetScroll: false,
  });
  const feedback = run && (run.running || (run.kind === 'load'
    ? loaded && run.failed > 0 && run.run_id !== dismissedLoad : run.run_id === resultId)) ? run : null;
  const results = new Map(feedback?.files.map((r) => [r.file, r]));
  const check = files.filter(checkable).map((f) => f.name);
  const updates = feedback?.kind === 'check' && !feedback.running && !feedback.error
    ? feedback.files.filter((r) => r.can_update && check.includes(r.file)).map((r) => r.file) : [];
  const folder = files.filter((f) => inFolder(f) || f.state === 'error');
  const views = {
    folder: loaded ? folder : files,
    missing: files.filter((f) => f.state === 'missing'),
    untracked: files.filter((f) => f.state === 'untracked'),
  };
  const tabs: [View, string][] = loaded
    ? [['folder', 'In folder'], ['missing', 'Not in folder'], ['untracked', 'Not tracked']]
    : [['folder', 'On the server']];
  const flagged = folder.filter((f) => f.same_name?.length || f.error || f.state === 'error' || needsTool(f) || needsLink(f)
    || results.get(f.name)?.state === 'failed' || updates.includes(f.name));
  const query = fold(search.q?.trim() ?? '');
  const searchBox = useRef<HTMLDivElement>(null);
  const find = (q: string) => void navigate({
    search: (s) => ({ ...s, q: q || undefined }), replace: true, resetScroll: false,
  });
  const visible = (attention ? flagged : views[tab]).filter((f) => matches(f, query));
  // Load reports paths before they exist in Source. Keep them readable until the refreshed rows arrive.
  const known = new Set(files.map((f) => f.name));
  const pending = feedback?.files.filter((r) => !known.has(r.file) && fold(r.file).includes(query) && (!attention || r.state === 'failed')) ?? [];
  const groups = groupFiles(files, visible, phases);
  const selectable = views[tab].filter(selectableFile).map((f) => f.name);
  const selected = picked.filter((name) => selectable.includes(name));
  const shownPicks = visible.filter(selectableFile).map((f) => f.name);
  const checked = shownPicks.filter((name) => selected.includes(name)).length;
  const uploads = files.filter((f): f is FileRow & { id: number } => f.id != null && selected.includes(f.name));
  const linkIds = uploads.map((f) => f.id);
  const common = uploads.every((f) => f.phase === uploads[0]?.phase) ? uploads[0]?.phase : null;
  const hidden = selected.filter((name) => !visible.some((f) => f.name === name)).length;
  const targets = files.filter((f) => eligible(f) && (!selected.length || selected.includes(f.name)));
  const chosen = targets.filter(usable).map((f) => f.name);
  // A checked but unusable primary must not turn a bulk selection into a manual promotion.
  const blocked = new Set(files.filter((f) => selected.includes(f.name) && !usable(f)).map((f) => f.name));
  const uploadTargets = targets.filter((f) => usable(f) && (selected.length ? !blocked.has(f.counted_file ?? f.name) : primary(f)));
  const uploadCount = new Set(uploadTargets.map((f) => f.counted_file ?? f.name)).size;
  const missing = targets.filter(needsTool).map((f) => f.name);
  const lastUpload = files.filter((f) => f.uploaded_at).sort((a, b) => Date.parse(b.uploaded_at ?? '') - Date.parse(a.uploaded_at ?? ''))[0];
  const fail = (e: unknown) => toast(errorMessage(e), true);
  const refreshAfterWrite = useCallback(() => qc.invalidateQueries({ queryKey: sourceQuery(epic).queryKey }), [epic, qc]);
  const linking = link.isPending || setPhase.isPending || setTask.isPending || autoLink.isPending;
  const busy = linking || !!run?.running || start.isPending || setFolder.isPending || upload.isPending || (write && current.isPending)
    || untrack.isPending || track.isPending || setManageScope.isPending || remove.isPending;
  const toggleScope = async () => {
    const next = await setManageScope.mutateAsync(!view.manage_scope);
    setPicked([]);
    setClearing(null);
    setPreview(null);
    dismissResult();
    toast(`Manage scope turned ${next.manage_scope ? 'on' : 'off'}. Load again before workbook actions.`, 'success');
  };
  const confirmRemoval = async (f: FileRow) => {
    if (f.state === 'missing') {
      if (f.id == null) return;
      await remove.mutateAsync(f.id).finally(() => setRemoving(null));
      toast(`${f.name} removed`, 'success');
      return;
    } else {
      await untrack.mutateAsync(f.name);
      setPicked((names) => names.filter((name) => name !== f.name));
      setClearing(null);
      setPreview((p) => {
        if (!p) return null;
        const results = p.results.filter((r) => r.file !== f.name);
        return results.length ? { ...p, results } : null;
      });
      toast(`Stopped tracking ${f.name}`, 'success');
    }
    setRemoving(null);
  };
  const load = async (path: string) => {
    if (path !== (view.path ?? '')) await setFolder.mutateAsync(path);
    await start.mutateAsync(undefined);
  };
  const tool = (operation: Schemas['ToolDataIn']['operation'], names: string[], force?: boolean) => {
    if (write && names.length && !busy) void start.mutateAsync({ operation, files: names, force }).catch(fail);
  };
  useEffect(() => {
    if (!run || current.isFetching || current.isError) return;
    const seen = `testing.seen.${epic}`;
    if (run.running) {
      sessionStorage.setItem(seen, run.run_id);
      sessionStorage.removeItem(resultKey);
      setResultId(null);
      setClearing(null);
      setPreview(null);
      return;
    }
    const handled = `testing.handled.${epic}`;
    if (sessionStorage.getItem(handled) === run.run_id) return;
    sessionStorage.setItem(handled, run.run_id);
    // The server retains the last run for every writer. Only report work this tab followed.
    if (sessionStorage.getItem(seen) !== run.run_id) return;
    if (run.error) toast(run.error, true);
    setClearing(null);
    setPreview(null);
    if (run.kind !== 'load') {
      sessionStorage.setItem(resultKey, run.run_id);
      setResultId(run.run_id);
    }
    if (run.kind !== 'check') void refreshAfterWrite();
  }, [run, current.isFetching, current.isError, epic, resultKey, refreshAfterWrite, toast]);

  const send = (target?: string) => {
    const names = target ? [target] : uploadTargets.map((f) => f.name);
    if (!names.length) return;
    // Only the explicit Upload all action may send the empty-list sentinel.
    void upload.mutateAsync(target || selected.length ? names : []).then((next) => {
      if (!target) setPicked([]);
      const uploaded = next.files.filter((f) => names.includes(f.name) && usable(f) && f.id != null);
      const ids = new Set(uploaded.map((f) => f.id));
      toast(ids.size ? `Uploaded ${fileCount(ids.size)}` : 'No results uploaded', ids.size ? 'success' : true);
      const unphased = [...new Set(uploaded.flatMap((f) => f.id != null && !f.phase ? [f.id] : []))];
      setAsking(unphased.length ? unphased : null);
    }, fail);
  };
  const linkUploads = async (ids: number[], phase: string, task: string) => {
    await setPhase.mutateAsync({ files: ids, phase });
    if (task) {
      try {
        await setTask.mutateAsync({ files: ids, task });
      } catch (error) {
        toast(`Phase saved. Task link failed. ${errorMessage(error)}`, true);
        return;
      }
    }
    setAsking(null);
    toast(`Linked ${fileCount(ids.length)} to ${tasks.find((t) => t.key === task)?.name ?? phase}`, 'success');
  };
  const detect = (ids: number[]) => void autoLink.mutateAsync(ids).then((v) => {
    const all = v.results.length > 0 && v.results.every((r) => r.outcome === 'linked');
    toast(v.results.length ? autoLinkMessage(v.results) : 'No file has a Task without a function', all ? 'success' : false);
  }, fail);
  const detectable = files.filter((f) => f.id != null && f.phase && f.task_key && !f.function);
  const canClear = statuses.length > 0;
  const startClear = (file?: string) => { setClearing({ file }); setPreview(null); };
  const clearFiles = clearing?.file == null ? chosen : files.filter((f) => f.name === clearing.file && usable(f)).map((f) => f.name);
  const showWorkbookControls = write && tab !== 'missing';
  const columns = 2 + (write ? 2 : 0) + (showWorkbookControls ? 1 : 0);
  const panel = preview && !run?.running && (
    <PreviewPanel visible={tab === 'folder'} epic={epic} preview={preview} close={() => setPreview(null)} blocked={busy}
      applied={() => { setPreview(null); void refreshAfterWrite(); }} />
  );
  return (
    <>
      <SourceCard view={view} write={write} busy={busy} load={load} toggleScope={() => void toggleScope().catch(fail)} />
      {write && current.isError && <QueryError error={current.error} />}
      <section className="card tc-tool" aria-label="Test case files">
        <div className="tc-tool-head">
          <div className="tc-tool-line">
            <span className="title">Files</span>
            <span className="spacer" />
            <span className="eyebrow">{lastUpload
              ? `Last upload by ${lastUpload.uploaded_by ?? 'someone'}, ${relTime(lastUpload.uploaded_at)}` : 'Nothing uploaded yet'}</span>
          </div>
          <div className="tc-tool-line">
            <Seg label="Files shown" items={tabs.map(([key, label]) => [key, label, views[key].length])}
              value={tab} onPick={(key) => show(key)} />
            {loaded && tab === 'folder' && (
              <button type="button" className="tc-filter" aria-pressed={attention} onClick={() => show('folder', !attention)}>
                <Icon name="triangle-alert" size={14} /> Needs attention · {flagged.length}
              </button>
            )}
            <div ref={searchBox} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)', flex: '1 1 220px', maxWidth: 320, minWidth: 0 }}>
              <TextField size="sm" iconBefore="search" aria-label="Search files" placeholder="File, Task, function or Phase"
                value={search.q ?? ''} onChange={find} style={{ flex: 1, minWidth: 0 }} />
              {search.q && <IconButton size="sm" icon="x" label="Clear file search" onClick={() => {
                find('');
                searchBox.current?.querySelector('input')?.focus();
              }} />}
            </div>
          </div>
          {write && selected.length > 0 && (
            <div className="tc-tool-line">
              <b>{selected.length} selected{hidden > 0 && ` · ${hidden} hidden`}</b>
              {linkIds.length > 0 && <BulkLinks key={linkIds.join(',') + '/' + common} count={linkIds.length} common={common}
                phases={phases} tasks={tasks} busy={busy}
                onPhase={(phase) => void setPhase.mutateAsync({ files: linkIds, phase }).catch(fail)}
                onTask={(task) => void setTask.mutateAsync({ files: linkIds, task }).catch(fail)} />}
              <Button appearance="link" size="sm" onClick={() => setPicked([])}>Clear selection</Button>
            </div>
          )}
          <div className="tc-tool-line">
            <span>{tab === 'missing' ? 'Uploaded results kept on the server.'
              : tab === 'untracked' ? 'Left out of workbook actions.'
                : loaded ? nextSteps(folder, results, updates) : 'Load the folder to read the workbooks.'}</span>
            {tab === 'folder' && write && (
              <div className="tc-tool-actions">
                <div className="tc-tool-group">
                  <Button appearance={missing.length ? 'primary' : 'secondary'} size="sm" iconBefore="file-check"
                    disabled={busy || !missing.length} onClick={() => tool('create', missing)}>
                    Create TOOL_DATA{missing.length > 0 && ` in ${fileCount(missing.length)}`}
                  </Button>
                  <Button appearance="secondary" size="sm" iconBefore="scan-search" disabled={busy || !check.length}
                    onClick={() => tool('check', check)}>
                    Check TOOL_DATA{loaded && ` in all ${check.length}`}
                  </Button>
                </div>
                <div className="tc-tool-group">
                  <Button appearance="secondary" size="sm" iconBefore="wand-sparkles" disabled={linking || upload.isPending || !detectable.length}
                    title="Link each file with a Task to the one function of the Task that ends its name" onClick={() => detect(detectable.map((f) => f.id as number))}>
                    Auto-detect functions
                  </Button>
                </div>
                <div className="tc-tool-group">
                  <Button appearance={!missing.length && uploadCount ? 'primary' : 'secondary'} size="sm" iconBefore="upload-cloud"
                    disabled={busy || !uploadCount} onClick={() => send()}>
                    {selected.length ? `Upload ${fileCount(uploadCount)}` : loaded ? 'Upload all results' : 'Upload results'}
                  </Button>
                  {loaded && (
                    <Menu label="More actions" disabled={busy || !chosen.length || !canClear}
                      button={(props) => <Button {...props} appearance="secondary" size="sm" iconBefore="ellipsis">More</Button>}>
                      {(close) => <MenuItem onSelect={() => { close(); startClear(); }}><Icon name="eraser" size={14} />Clear results…</MenuItem>}
                    </Menu>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        {feedback && (
          <FileProgress run={feedback} inFolder={tab === 'folder'} busy={busy} updates={updates.length} update={() => tool('update', updates)}
            viewFailures={() => show('folder', true)}
            dismiss={() => feedback.kind === 'load' ? setDismissedLoad(feedback.run_id) : dismissResult()} />
        )}
        {canClear && clearing && clearFiles.length > 0 && (
          <ClearPanel blocked={busy} visible={tab === 'folder'} epic={epic} statuses={statuses} files={clearFiles} close={() => setClearing(null)}
            onPreview={(p) => { setClearing(null); setPreview(p); }} />
        )}
        {asking && write && (
          <UploadQuestion key={asking.join(',')} count={asking.length} phases={phases} tasks={tasks} busy={busy}
            close={() => setAsking(null)} link={(phase, task) => void linkUploads(asking, phase, task).catch(fail)} />
        )}
        {panel}
        <div className="tc-tool-scroll">
          <table className="tc-table">
            <thead>
              <tr>
                {write && (
                  <th className="tc-tool-select">
                    <input type="checkbox" aria-label="Select every file shown" disabled={!shownPicks.length}
                      ref={(el) => { if (el) el.indeterminate = checked > 0 && checked < shownPicks.length; }}
                      checked={checked > 0 && checked === shownPicks.length}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setPicked((old) => on ? [...new Set([...old, ...shownPicks])] : old.filter((n) => !shownPicks.includes(n)));
                      }} />
                  </th>
                )}
                <th>File and function</th><th className="tc-tool-status">Status</th>
                {showWorkbookControls && <th className="tc-tool-next">Next</th>}
                {write && <th className="tc-tool-menu"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {tab === 'folder' && pending.map((r) => (
                <tr key={r.file}>
                  <td colSpan={columns}>
                    <span className="heading">{r.file}</span> · <span>{progressLabels[r.state]}</span>
                    <FileIssues result={r} kind={feedback?.kind} busy={busy} canConfigure={canConfigure} onForce={write ? (op) => tool(op, [r.file], true) : undefined} />
                  </td>
                </tr>
              ))}
              {groups.flatMap((g) => [
                  <tr className="tc-phase" key={'phase:' + (g.phase ?? '')}>
                    <td colSpan={columns}>
                      <b>{g.phase ?? 'No phase'}</b> · {fileCount(g.files.length)}
                      {g.phase == null && g.files.some((f) => !f.counted_file || f.name === f.counted_file) && ' · link a Phase to include results in Summary'}
                    </td>
                  </tr>,
                  ...g.files.map((f) => (
                    <Workbook epic={epic} key={'file:' + f.name} file={f} tasks={tasks} phases={phases} write={write} canConfigure={canConfigure} showWorkbookControls={showWorkbookControls}
                      busy={busy} linking={linking || upload.isPending}
                      run={feedback} result={results.get(f.name)} canUpdate={updates.includes(f.name)}
                      selected={selected.includes(f.name)} select={(on) => setPicked((p) => on ? [...p, f.name] : p.filter((n) => n !== f.name))}
                      onPhase={(phase) => { if (f.id != null) void setPhase.mutateAsync({ files: [f.id], phase }).catch(fail); }}
                      onTask={(task) => { if (f.id != null) void setTask.mutateAsync({ files: [f.id], task }).catch(fail); }}
                      onFunction={(fn) => { if (f.id != null) void link.mutateAsync({ id: f.id, fn }).catch(fail); }}
                      onSuggestion={(s) => { if (f.id != null) void link.mutateAsync({ id: f.id, fn: s.function }).catch(fail); }}
                      detect={() => { if (f.id != null) detect([f.id]); }}
                      process={(operation, force) => tool(operation, [f.name], force)} upload={() => send(f.name)}
                      clear={canClear ? () => startClear(f.name) : undefined} remove={() => setRemoving(f)}
                      track={() => void track.mutateAsync(f.name).then(() => toast(`Tracking ${f.name} again`, 'success'), fail)} />
                  )),
              ])}
            </tbody>
          </table>
          {!visible.length && !(tab === 'folder' && pending.length) && (
            <div className="empty-row">
              {query ? 'No files match. Clear the search or change the filters.'
                : tab !== 'folder' || attention ? 'No file here.'
                : !view.path ? 'Pick the folder of this anken’s test case files, then Load.'
                  : !loaded ? 'Load the folder to read its test case files.'
                    : 'No .xlsx file in the folder yet. Load it again after adding test case files.'}
            </div>
          )}
        </div>
      </section>
      {removing && (
        <RemoveDialog f={removing} busy={busy} close={() => setRemoving(null)}
          confirm={() => void confirmRemoval(removing).catch(fail)} />
      )}
    </>
  );
}

/** The folder of this anken's test case files on this machine, and Load (it reads every workbook; nothing is sent yet). */
function SourceCard({ view, write, busy, load, toggleScope }: {
  toggleScope: () => void;
  view: Schemas['SourceView']; write: boolean; busy: boolean; load: (path: string) => Promise<void>;
}) {
  const toast = useToast();
  const [path, setPath] = useState(view.path ?? '');
  const browse = useBrowse();
  const run = () => load(path.trim()).catch((e: unknown) => toast(errorMessage(e), true));
  const scopeSwitch = (
    <Button role="switch" aria-checked={view.manage_scope} appearance="subtle"
      disabled={!write || busy} onClick={toggleScope}>
      Manage scope
      <span className="tc-switch" aria-hidden="true" />
    </Button>
  );
  return (
    <section className="card" aria-label="Source" style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {write ? (
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <TextField label="Test case folder" mono className="tc-tool-path" title={path} value={path} onChange={setPath} placeholder="/path/to/the/folder" style={{ flex: '1 1 260px', minWidth: 0 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void run(); }} />
          <div className="tc-tool-group">
            <Button appearance="secondary" iconBefore="folder-open" disabled={busy || browse.isPending}
              onClick={() => browse.mutateAsync(path || null).then((r) => { if (r.path) setPath(r.path); }, (e: unknown) => toast(errorMessage(e), true))}>
              Browse
            </Button>
            <Button appearance={view.loaded_at ? 'secondary' : 'primary'} iconBefore="refresh-cw" disabled={busy || !path.trim()} onClick={() => void run()}>Load</Button>
            {scopeSwitch}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="eyebrow">Test case folder</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="mono heading" style={{ overflowWrap: 'anywhere' }}>{view.path ?? 'Not set'}</span>
            {scopeSwitch}
          </div>
        </div>
      )}
      <span className="eyebrow">
        {view.loaded_at ? `Loaded ${relTime(view.loaded_at)} · results stay on this page until they are uploaded` : 'Not loaded since Team Tracker started · Load reads the workbooks. Upload saves their results on the server.'}
      </span>
    </section>
  );
}

const progressLabels = { waiting: 'Waiting', working: 'Working', done: 'Done', failed: 'Failed' };
const failures = { load: 'Cannot read file', check: 'Check failed', create: 'Create failed', update: 'Update failed' };

function fileStatus(f: FileRow, run: Run | null, result: Result | undefined, canUpdate: boolean) {
  const chip = (label: string, tone: string, icon: IconName, sub: string) => ({ label, tone, icon, sub });
  if (run?.running && result && (result.state === 'waiting' || result.state === 'working')) {
    return chip(progressLabels[result.state], 'ready', result.state === 'waiting' ? 'clock' : 'refresh-cw', '');
  }
  if (f.state === 'missing') return chip('Not in folder', 'muted', 'folder-open', '');
  if (f.state === 'untracked') return chip('Not tracked', 'muted', 'eye-off', '');
  if (f.state === 'uploaded') return chip('On the server', 'muted', 'upload-cloud', '');
  if (canUpdate) return chip('TOOL_DATA differs', 'attention', 'triangle-alert', '');
  if (run && result?.state === 'failed' && run.kind !== 'load') {
    return chip(failures[run.kind], 'failed', 'triangle-alert', f.state === 'new' ? 'New' : '');
  }
  if (f.error || f.state === 'error' || result?.state === 'failed') {
    return chip('Cannot read file', 'failed', 'triangle-alert', checkable(f) ? 'Run Check TOOL_DATA' : 'Fix the workbook and Load again');
  }
  if (needsTool(f)) return chip('Needs TOOL_DATA', 'attention', 'triangle-alert', f.id == null ? 'New · Not uploaded' : 'No TOOL_DATA');
  if (f.state === 'duplicate') return chip('Not counted', 'muted', 'eye-off', '');
  if (f.state === 'changed' && !f.changed) return chip('TOOL_DATA changed', 'ready', 'upload', '');
  if (f.state === 'new') return chip('Ready to upload', 'ready', 'upload', 'New');
  if (f.state === 'changed') return chip(`Changed ${f.changed}`, 'ready', 'upload',
    `${f.changed} ${f.changed === 1 ? 'result differs' : 'results differ'} from the upload`);
  return chip('Up to date', 'ok', 'circle-check', '');
}

function Workbook({ epic, file: f, phases, onPhase, tasks, write, canConfigure, showWorkbookControls, busy, linking, run, result, canUpdate, selected, select, onTask, onFunction, onSuggestion, detect, process, upload, clear, track, remove }: {
  phases: string[]; onPhase: (phase: string | null) => void;
  epic: string; file: FileRow; tasks: Schemas['ExecuteTask'][]; write: boolean; canConfigure: boolean; showWorkbookControls: boolean; busy: boolean; linking: boolean;
  run: Run | null; result?: Result; canUpdate: boolean; selected: boolean; select: (on: boolean) => void;
  onTask: (task: string | null) => void; onFunction: (fn: string | null) => void; detect: () => void;
  onSuggestion: (s: Schemas['Suggestion']) => void;
  process: (operation: Schemas['ToolDataIn']['operation'], force?: boolean) => void;
  upload: () => void; clear?: () => void; track: () => void; remove: () => void;
}) {
  const [picker, setPicker] = useState<'idle' | 'editing' | 'closed'>('idle');
  const editing = picker === 'editing';
  const status = fileStatus(f, run, result, canUpdate);
  const otherPaths = f.same_name?.filter((path) => path !== f.counted_file) ?? [];
  const readable = f.state !== 'missing' && f.state !== 'untracked' && f.state !== 'error' && !f.error;
  const linked = f.task && f.function ? functionLabel(f.task, f.function) : f.task ? `${f.task} · Function not linked` : null;
  const canDetect = !!f.phase && !!f.task_key && !f.function;
  const tool = () => process(f.has_tool_data ? 'check' : 'create');
  const retry = run?.kind === 'create' && result?.state === 'failed';
  const action = (label: string, click: () => void) =>
    <Button appearance="secondary" size="sm" disabled={busy} onClick={click}>{label}</Button>;
  const linkNext = needsLink(f) && f.state === 'same' && !canUpdate && !needsTool(f) && result?.state !== 'failed';
  const edit = () => setPicker('editing');
  const next = () => {
    if (f.state === 'untracked') return action('Track again', track);
    if (f.state === 'duplicate' && usable(f)) return action('Upload this copy', upload);
    if (canUpdate) return action('Update', () => process('update'));
    if (needsTool(f)) return action(retry ? 'Retry' : 'Create', tool);
    if (checkable(f) && (result?.state === 'failed' || f.state === 'error')) return action('Check', tool);
    if (usable(f) && f.state !== 'same') return action('Upload', upload);
    if (linkNext && canDetect) return <Button appearance="secondary" size="sm" iconBefore="wand-sparkles" disabled={linking} onClick={detect}>Auto-detect</Button>;
    if (linkNext) {
      const label = f.phase ? 'Link Task' : 'Link Phase';
      return editing ? null : <Button autoFocus={picker === 'closed'} appearance="secondary" size="sm" iconBefore="link"
        disabled={linking} aria-label={`${label} for ${f.name}`} onClick={edit}>{label}</Button>;
    }
    return checkable(f) ? action('Check', tool) : null;
  };
  return (
    <tr>
      {write && <td>
        <input type="checkbox" aria-label={`Select ${f.name}`} disabled={!selectableFile(f)} checked={selected}
          onChange={(e) => select(e.target.checked)} />
      </td>}
      <td className="tc-file">
        <div className={f.state === 'untracked' ? 'muted' : 'heading'}>
          {f.id == null ? f.name : <Link className="tc-count" to="/testing/file" state={{ testingOrigin: 'tool' }}
            search={{ anken: epic, file: f.id, phase: f.phase ?? undefined }}>{f.name}</Link>}
        </div>
        {f.counted_file && (
          <div className="tc-tool-line" title={['Counted: ' + f.counted_file, ...otherPaths].join('\n')}>
            <span className="tc-chip" data-tone="attention"><Icon name="triangle-alert" size={14} />Same file name</span>
            <span>{f.counted_file === f.name ? 'Counted' : 'Using ' + f.counted_file}</span>
            {otherPaths.length > 0 && <span className="eyebrow">Also in {otherPaths.slice(0, 3).join(', ')}
              {otherPaths.length > 3 && ` and ${otherPaths.length - 3} more`}</span>}
          </div>
        )}
        {f.id != null && (
          editing && write && f.state !== 'untracked' ? <LinkPicker file={f} phases={phases} onPhase={onPhase} tasks={tasks} busy={linking} onTask={onTask} onFunction={onFunction} close={() => setPicker('closed')} />
            : <div className="tc-tool-line">
              {f.function ? linked : <span className={f.state === 'missing' ? 'tc-unlinked tc-unlinked-missing' : 'tc-unlinked'}><Icon name="link" size={14} /> {linked ?? (f.phase ? 'Task not linked' : 'Not linked')}</span>}
              {write && f.state !== 'untracked' && (!linkNext || canDetect) && <IconButton autoFocus={picker === 'closed'} size="sm" icon="pencil" label={`Edit the link of ${f.name}`} disabled={linking} onClick={edit} />}
              {write && f.state !== 'untracked' && canDetect && !linkNext && <Button appearance="subtle" size="sm" iconBefore="wand-sparkles" disabled={linking} onClick={detect}>Auto-detect</Button>}
            </div>
        )}
        {write && f.task_key && !f.function && f.suggestion && f.state !== 'untracked' && !editing
          && <Suggestion file={f} suggestion={f.suggestion} busy={linking} onLink={onSuggestion} />}
        <FileIssues key={run?.run_id} result={result} error={f.error} kind={run?.kind} busy={busy} canConfigure={canConfigure}
          onForce={write && (eligible(f) || checkable(f)) ? (op) => process(op, true) : undefined} />
      </td>
      <td>
        <div className="tc-file-status">
          <span className="tc-tool-line">
            <span className="tc-chip" data-tone={status.tone}><Icon name={status.icon} size={12} />{status.label}</span>
            {readable && <ToolDataMark has={f.has_tool_data} />}
          </span>
          {status.sub && <span className="eyebrow">{status.sub}</span>}
          {result?.state === 'done' && <span className="eyebrow">
            {run?.kind === 'load' ? 'Done' : 'Success'}{result.already_up_to_date && ' · Already up to date'}
          </span>}
        </div>
      </td>
      {showWorkbookControls && <td>{next()}</td>}
      {write && <td><RowMenu f={f} busy={busy} tool={tool} clear={clear} track={track} remove={remove} /></td>}
    </tr>
  );
}

/** Whether Load found a TOOL_DATA sheet in the workbook: an icon, named for screen readers and on hover. */
function ToolDataMark({ has }: { has: boolean }) {
  const label = has ? 'TOOL_DATA read' : 'No TOOL_DATA';
  return (
    <span role="img" aria-label={label} title={label} className={has ? 'tc-tooldata' : 'tc-tooldata tc-tooldata-none'}>
      <Icon name={has ? 'file-check' : 'file-x'} size={16} />
    </span>
  );
}

function RowMenu({ f, busy, tool, clear, remove, track }: {
  f: FileRow; busy: boolean; tool: () => void; clear?: () => void; remove: () => void; track: () => void;
}) {
  const missing = f.state === 'missing';
  if (missing && f.id == null) return null;
  const label = `Actions for ${f.name}`;
  return (
    <Menu label={label} disabled={busy}
      button={(props) => <IconButton {...props} label={label} icon="ellipsis" size="sm" />}>
      {(close) => (
        <>
          {(eligible(f) || checkable(f)) && (
            <>
              <MenuItem onSelect={() => { close(); tool(); }}>
                <Icon name="file-check" size={14} />{f.has_tool_data ? 'Check TOOL_DATA' : 'Create TOOL_DATA'}
              </MenuItem>
              {clear && usable(f) && <MenuItem onSelect={() => { close(); clear(); }}><Icon name="eraser" size={14} />Clear results</MenuItem>}
            </>
          )}
          {f.state === 'untracked'
            ? <MenuItem onSelect={() => { close(); track(); }}><Icon name="rotate-ccw" size={14} />Track again</MenuItem>
            : <MenuItem onSelect={() => { close(); remove(); }}>
              <Icon name={missing ? 'trash-2' : 'eye-off'} size={14} />{missing ? 'Remove' : 'Stop tracking…'}
            </MenuItem>}
        </>
      )}
    </Menu>
  );
}

/** Which other results Clear results keeps: the last pick in this browser, else none. */
function initialKeep(): string[] {
  try {
    const stored = JSON.parse(readPref(KEEP_PREF) ?? 'null') as unknown;
    if (Array.isArray(stored)) return stored.filter((k): k is string => typeof k === 'string');
  } catch { /* fall back to the default */ }
  return [];
}

/** Every Cancel row, OOS included, is always left as it is (2026-12-20), so Cancel is not a choice here. */
function ClearPanel({ blocked, visible, epic, statuses, files, close, onPreview }: {
  blocked: boolean;
  visible: boolean; epic: string; statuses: StatusDef[]; files: string[]; close: () => void; onPreview: (p: Preview) => void;
}) {
  const toast = useToast();
  const clear = useClear(epic);
  const cancels = cancelKeys(statuses);
  const options = statuses.filter((s) => !s.empty && !cancels.has(s.key));
  const [keep, setKeep] = useState<string[]>(initialKeep);
  if (!visible) return null;
  const ordered = options.map((s) => s.key).filter((k) => keep.includes(k));
  const run = () => {
    writePref(KEEP_PREF, JSON.stringify(ordered));
    clear.mutateAsync({ files, keep: ordered, apply: false })
      .then((results) => onPreview({ keep: ordered, results }), (e: unknown) => toast(errorMessage(e), true));
  };
  return (
    <div className="tc-panel">
      <div className="title" style={{ fontSize: 13 }}>Clear results of {files.length === 1 ? files[0] : `${files.length} files`}</div>
      <div role="group" aria-label="Keep these results" className="tc-keep">
        <span className="eyebrow" style={{ width: '100%' }}>Keep these results</span>
        <span className="muted" style={{ width: '100%' }}>Their statuses stay as they are. Cancel rows are always kept as they are.</span>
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
        <Button size="sm" disabled={blocked || clear.isPending} onClick={run}>Preview</Button>
      </div>
    </div>
  );
}

/** What Apply would write, read from the workbooks; nothing is written until Apply. */
function PreviewPanel({ visible, epic, preview, close, applied, blocked }: {
  visible: boolean; epic: string; preview: Preview; close: () => void; applied: () => void; blocked: boolean;
}) {
  const toast = useToast();
  const clear = useClear(epic);
  if (!visible) return null;
  const busy = blocked || clear.isPending;
  const title = 'Clear results';
  const tokens = Object.fromEntries(preview.results.flatMap((r) => !r.error && r.rows > 0 && r.token ? [[r.file, r.token]] : []));
  const toApply = Object.keys(tokens);
  const apply = () => {
    if (!toApply.length || busy) return;
    clear.mutateAsync({ files: toApply, keep: preview.keep, apply: true, tokens }).then((results) => {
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
      {preview.results.map((r) => <ClearLines key={r.file} r={r} />)}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button appearance="subtle" size="sm" onClick={close}>Discard</Button>
        <Button size="sm" disabled={!toApply.length || busy} onClick={apply}>Apply</Button>
      </div>
    </section>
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
  const missing = f.state === 'missing';
  const action = missing ? 'Remove' : 'Stop tracking';
  const title = `${action} ${f.name}`;
  const link = f.function ? ` and its link to ${f.function}` : '';
  return (
    <div className="scrim" onClick={close}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px,100%)' }}>
        <div className="dialog-title" style={{ overflowWrap: 'anywhere' }}>{title}</div>
        <p style={{ margin: 0 }}>
          {missing
            ? `The file is no longer in the folder. Removing it deletes its uploaded results${link} from Team Tracker.`
            : `Team Tracker will leave this file out of workbook actions${f.id == null ? '' : `. Its uploaded results${link} stay and still count; Track again brings it back`}.`}{' '}
          The workbook itself is not touched.
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Button appearance="subtle" onClick={close}>Cancel</Button>
          <Button disabled={busy} onClick={confirm}>{action}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The function of its Task that the file name suggests (spec 2026-12-13, rule 6; kept by spec 2026-12-18, rules 12 and 15):
 * Link links the file to it, or the user picks another.
 */
function Suggestion({ file, suggestion, busy, onLink }: {
  file: FileRow; suggestion: Schemas['Suggestion']; busy: boolean; onLink: (s: Schemas['Suggestion']) => void;
}) {
  const label = functionLabel(suggestion.task, suggestion.function);
  return (
    <div className="tc-tool-line">
      <span className="eyebrow" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>Suggested: {label}</span>
      <Button appearance="subtle" size="sm" iconBefore="link" aria-label={`Link ${file.name} to ${label}`} disabled={file.id == null || busy}
        title={file.id == null ? 'Upload the file first' : undefined} onClick={() => onLink(suggestion)}>
        Link
      </Button>
    </div>
  );
}
