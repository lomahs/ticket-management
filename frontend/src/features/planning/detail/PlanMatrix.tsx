import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { useMeta } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, DateField, Icon, type IconName } from '../../../shared/ds';
import { dm, f2, WDN } from '../../../shared/format/dates';
import { STEPS } from '../../../shared/format/labels';
import { useOpenTicket } from '../../../shared/state/ticket';
import { useToast } from '../../../shared/state/toast';
import { detailPlanQuery, useCellWriter, useEditJiraLine, useEditStep, useDeleteStep, useOrderFunctions, useRenameFunction, useShiftPlan, type DetailPlanView, type MatrixLine } from './api';
import { EffortDays } from './EffortDays';
import { inOrder, lineMarks, movedTo, withTyped } from './matrixModel';
import { usePersonName, type Person } from './DetailPlan';
import { PushFlow } from './PushControls';
import { GO_TO_LINE, pushTable } from './pushTable';
import { InfoTip } from './InfoTip';
import { PlanHealth } from './PlanHealth';
import { counts, FootRow, GroupRow, LevelRow } from './MatrixRows';
import { left, LineActionsContext, slotOf, step, StepLine, type LineActions, type Slot } from './StepLine';

type Row = Schemas['EstimationRow'];
const route = getRouteApi('/app/planning/detail');
export type { Slot };

const weekday = (d: string) => WDN[new Date(`${d}T00:00:00Z`).getUTCDay()];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Where a line's step comes in its function (a ticket first). */
const stepOrder = (l: MatrixLine) => (l.step ? STEPS.findIndex((x) => x.k === l.step) + 1 : 0);

/** A function of the plan: a row not in Jira yet with its steps, or a function of the sub-tasks already in Jira. */
interface Group { key: string; name: string; row?: Row; lines: MatrixLine[] }
/** A Task of a phase (its sub-phase) and the functions under it. */
interface Sub { key: string; name: string; groups: Group[] }

type Status = 'planned' | 'notyet' | 'blocked';
const STATUS: [Status, string][] = [['planned', 'Planned'], ['notyet', 'Not yet planned'], ['blocked', 'Blocks the push']];

/** Past this many choices a menu has a box to find one. */
const FIND_FROM = 8;

/**
 * A pill that opens a list of choices to tick, with Unselect all and, for a long list, a box to find one by its text; it closes on
 * Escape or a click outside.
 */
function FilterMenu({ label, icon, picked, options, toggle, clear, wide, right, children }: {
  label: string; icon?: IconName; picked: number; options?: [string, string, string][]; toggle?: (v: string) => void; clear?: () => void;
  wide?: boolean; right?: boolean; children?: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const box = useRef<HTMLSpanElement>(null);
  const many = (options?.length ?? 0) > FIND_FROM;
  const needle = find.trim().toLowerCase();
  const listed = needle ? options?.filter(([, text]) => text.toLowerCase().includes(needle)) : options;
  useEffect(() => {
    if (!open) return;
    // the calendar of a date field in the menu opens outside it (on the page's body): a click or Escape there is the calendar's
    const inPicker = (t: EventTarget | null) => t instanceof Element && !!t.closest('.dp-pop');
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !inPicker(e.target)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.dp-pop')) setOpen(false); };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <span ref={box} className="pm-dd">
      <button type="button" className={`pm-pill${picked ? ' on' : ''}`} aria-haspopup="true" aria-expanded={open}
        onClick={() => { setOpen((x) => !x); setFind(''); }}>
        {icon && <Icon name={icon} size={13} />}{label}{picked > 0 && <span>{` (${picked})`}</span>}<Icon name="chevron-down" size={12} />
      </button>
      {open && (
        <div className={`pm-menu${wide ? ' wide' : ''}${right ? ' right' : ''}`} role="group" aria-label={label}>
          {many && (
            <label className="pm-find">
              <Icon name="search" size={13} />
              <input type="search" placeholder={`Find a ${label.toLowerCase()}`} aria-label={`Find a ${label.toLowerCase()}`} value={find} autoFocus
                onChange={(e) => setFind(e.target.value)} />
            </label>
          )}
          {clear && <button type="button" className="pm-unsel" disabled={!picked} onClick={clear}>Unselect all</button>}
          {listed?.map(([v, text, on]) => (
            <label key={v} className="pm-opt">
              <input type="checkbox" checked={on === 'on'} onChange={() => toggle?.(v)} />{text}
            </label>
          ))}
          {many && listed?.length === 0 && <span className="pm-none">{`No ${label.toLowerCase()} matches`}</span>}
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </span>
  );
}

/**
 * The plan as a matrix, in four levels: phase › sub-phase (the Task) › function › step (one line per sub-task), with each step's
 * PIC, Plan Estimation, Planned, Not yet plan and dates, then the hours planned on each day. A level folds; folded, it shows the
 * hours of its steps per day. A row not in Jira yet picks its people on its steps' PIC cells (the step's PIC by Settings › Step
 * weights, the JM on JM Review), which set the function's BA, BAL or JM; a sub-task in Jira changes its PIC and is kept until the
 * push. Every day can be planned, past ones too (a sub-task in Jira keeps the past day typed here until the push; a Done one takes
 * it at once, Jira is not changed); the hours logged show under the plan.
 *
 * The figures are the planning ones, no actuals: Plan Estimation (the Original Estimate), Planned (every day's hours) and Not
 * yet plan; what is left to plan blocks the push and is counted in the problems above.
 */
export function PlanMatrix({ epic, v: plan, people, admin, assign, start, end, intro }: {
  epic: string; v: DetailPlanView; people: Person[]; admin: boolean;
  assign: (r: Row, slot: Slot, id: string | null) => void;
  /** the screen's bar: what starts it (Add, More), what ends it (the work in its order); where the plan stands goes between */
  start?: ReactNode; end?: ReactNode;
  /** what shows between the bar and the effort (the way through an empty plan) */
  intro?: ReactNode;
}) {
  const toast = useToast();
  const openTicket = useOpenTicket();
  const today = useMeta().data?.today ?? '';
  const edit = useEditStep(epic);
  const cells = useCellWriter(epic);
  // the hours typed show at once, before the plan that follows comes back
  const v = withTyped(plan, cells.typed);
  const jira = useEditJiraLine(epic);
  const shift = useShiftPlan(epic);
  const del = useDeleteStep(epic);
  const renaming = useRenameFunction(epic);
  const order = useOrderFunctions(epic);
  // the steps picked to shift or push (line refs; a function picks all of its own), and by how many working days which way
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [by, setBy] = useState('1');
  const [way, setWay] = useState<'later' | 'earlier'>('later');
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [pics, setPics] = useState<Set<string>>(new Set());
  const [statuses, setStatuses] = useState<Set<string>>(new Set());
  const [stories, setStories] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Done lines (Resolved or Closed in Jira), of which only the days can change: hidden until asked for, in the URL
  const showDone = route.useSearch({ select: (s) => !!s.done });
  const navigate = route.useNavigate();
  // the days in view are kept here, not by the router, which would put back where they were scrolled before
  const setShowDone = (on: boolean) => navigate({ search: (s) => ({ ...s, done: on || undefined }), replace: true, resetScroll: false });
  // every column, or only the ones planning needs (Planned, Start, End and Actual remaining left out): more days fit; in the URL
  const full = route.useSearch({ select: (s) => !!s.cols });
  const setFull = (on: boolean) => navigate({ search: (s) => ({ ...s, cols: on || undefined }), replace: true });
  // the effort per member folded to one line: the matrix has the height; in the URL
  const effortOpen = route.useSearch({ select: (s) => s.effort !== 'folded' });
  const setEffortOpen = (on: boolean) => navigate({ search: (s) => ({ ...s, effort: on ? undefined : 'folded' as const }), replace: true });
  // the columns before the days
  const lead = full ? 8 : 4;
  const scroller = useRef<HTMLDivElement>(null);
  // the effort per member per day above: the widths of the matrix's columns, and its days scrolled with the matrix's
  const effort = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState<number[]>([]);
  // the width of the matrix's vertical scrollbar: the effort above scrolls as far past its days, so the last ones line up too
  const [gutter, setGutter] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const matrix = useRef<HTMLElement>(null);
  const personName = usePersonName(people);
  const name = (id?: string | null) => (id ? personName(id) : '');
  const open = v.rows.filter((r) => !r.pushed_at);
  const fail = (e: unknown) => toast(errorMessage(e), true);
  const sendStep = (l: MatrixLine, p: { effort_h?: number | null; removed?: boolean }) => {
    if (l.row_id == null) return Promise.resolve();
    return edit.mutateAsync({ row_id: l.row_id, step: l.step, effort_h: l.edited ? l.total_h : null, removed: l.removed, ...p }).catch(fail);
  };
  const sendCell = (l: MatrixLine, day: string, hours: number) => cells.send({ ref: l.ref, day, hours }).catch(fail);
  const sendJira = (key: string, total: number | null, pic: string | null) => jira.mutateAsync({ key, total_h: total, pic_id: pic }).catch(fail);
  // Ctrl / Cmd + K: the search
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); search.current?.focus(); search.current?.select(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  // phases in the rows' order, then any other; in each, its Tasks; in each, its functions as they were dragged, else
  // the rows not in Jira yet, then the functions in Jira
  const phases = [...new Set([...open.map((r) => r.phase), ...v.lines.map((l) => l.phase)])]
    .filter((p) => open.some((r) => r.phase === p) || v.lines.some((l) => l.phase === p));
  const subsOf = (p: string): Sub[] => {
    // a row's steps already in Jira (linked_row_id) show in its function, in step order with the steps still to create
    const groups: [string, Group][] = open.filter((r) => r.phase === p)
      .map((r) => [r.subphase, { key: `row:${r.id}`, name: r.function_name, row: r,
        lines: v.lines.filter((l) => l.row_id === r.id || l.linked_row_id === r.id).sort((a, b) => stepOrder(a) - stepOrder(b)) }]);
    // a function in Jira is its name under its Task, as in the Function Matrix: the same name under another Task is another one
    const inJira = new Map<string, [string, Group]>();
    for (const l of v.lines) {
      if (l.issue_key == null || l.phase !== p || open.some((r) => r.id === l.linked_row_id)) continue;
      const id = `${l.subphase}\u0000${l.function}`;
      const g = inJira.get(id) ?? [l.subphase, { key: `jira:${p}:${l.subphase}:${l.function}`, name: l.function, lines: [] }];
      g[1].lines.push(l);
      inJira.set(id, g);
    }
    const subs = new Map<string, Sub>();
    for (const [s, g] of [...groups, ...inJira.values()]) {
      const sub = subs.get(s) ?? { key: `sub:${p}:${s}`, name: s || 'No Task', groups: [] };
      sub.groups.push(g);
      subs.set(s, sub);
    }
    return [...subs.values()].map((s) => ({ ...s, groups: inOrder(s.groups, order.moved) }));
  };
  const tree = phases.map((p) => ({ phase: p, subs: subsOf(p) }));
  const allGroups = tree.flatMap((t) => t.subs.flatMap((s) => s.groups));

  // a row's step picks the function's person in its slot; a sub-task in Jira its own PIC
  const rowOf = (l: MatrixLine) => open.find((r) => r.id === l.row_id);
  const picOf = (l: MatrixLine) => { const s = slotOf(l); const r = rowOf(l); return (s && r ? r[s] : l.pic_id) ?? ''; };

  // what is wrong where: the problems on their row (the lines' own come with each line)
  const rowIssues = (r: Row) => [...new Set(v.issues.filter((i) => i.row_id === r.id && i.field === 'task').map((i) => i.message))];

  // the filters
  // the filters that hide lines, then the days shown, which hide none
  const hiding = !!q.trim() || pics.size > 0 || statuses.size > 0 || stories.size > 0;
  const filtering = hiding || !!from || !!to;
  const needle = q.trim().toLowerCase();
  // what the push refuses, as its table has it: one source for the Blocks the push filter
  const blocking = statuses.has('blocked') ? new Set(pushTable(v, null).failing.map((r) => r.ref)) : null;
  const passes = (l: MatrixLine, g: Group, sub: Sub) => {
    if (needle && ![l.summary, step(l.step)?.short ?? '', g.name, sub.name, l.issue_key ?? ''].some((t) => t.toLowerCase().includes(needle))) return false;
    if (pics.size && !pics.has(picOf(l))) return false;
    if (statuses.size) {
      const st: Record<Status, boolean> = { planned: l.plan_h > 0.005, notyet: left(l), blocked: !!blocking?.has(l.ref) };
      if (![...statuses].some((s) => st[s as Status])) return false;
    }
    return !stories.size || stories.has(g.key);
  };
  // the days of the Done lines too while those show
  const span = showDone ? plan.window_done : plan.window;
  const spanEnd = span.at(-1) ?? '';
  const ahead = plan.window_ahead;
  // kept as it is while the window and the days asked do not change: every line gets it
  // a To after the plan's days opens the days up to it, to plan on
  const days = useMemo(() => [...span, ...(to ? ahead.filter((d) => d > spanEnd) : [])].filter((d) => (!from || d >= from) && (!to || d <= to)),
    [span, spanEnd, ahead, from, to]);
  // without a To the plan's days show: a From after them would leave none
  const changeTo = (d: string) => { setTo(d); if (!d && from > spanEnd) setFrom(''); };
  const linesShown = (g: Group, sub: Sub) => g.lines.filter((l) => (showDone || !l.closed) && (!filtering || passes(l, g, sub)));
  // each function's lines that show, once per render: the counts, the rows and the total per day all read them
  const shown = new Map(tree.flatMap((t) => t.subs.flatMap((s) => s.groups.map((g) => [g, linesShown(g, s)] as const))));
  const shownLines = (g: Group) => shown.get(g) ?? [];
  const doneCount = v.lines.filter((l) => l.closed).length;
  const total = v.lines.filter((l) => showDone || !l.closed).length;
  const matched = tree.reduce((a, t) => a + t.subs.reduce((b, s) => b + s.groups.reduce((c, g) => c + shownLines(g).length, 0), 0), 0);
  const toggleIn = (set: (f: (s: Set<string>) => Set<string>) => void) => (x: string) =>
    set((s) => { const n = new Set(s); if (n.has(x)) n.delete(x); else n.add(x); return n; });
  const clearHiding = () => { setQ(''); setPics(new Set()); setStatuses(new Set()); setStories(new Set()); };
  const clearAll = () => { clearHiding(); setFrom(''); setTo(''); };
  // from the plan status above: the matrix shows only those lines, and comes into view
  const showOnly = (apply: () => void) => {
    clearHiding();
    apply();
    matrix.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); // none in a test's DOM
  };

  const togglePick = toggleIn(setPicked);
  // the steps of a function that can be picked: not removed, not Done
  const pickable = (g: Group) => g.lines.filter((l) => !l.removed && !l.closed).map((l) => l.ref);
  const pickOf = (g: Group): 'all' | 'some' | 'none' => {
    const refs = pickable(g);
    const n = refs.filter((r) => picked.has(r)).length;
    return n === 0 ? 'none' : n === refs.length ? 'all' : 'some';
  };
  // a function picks or unpicks all of its steps at once
  const pickAll = (k: string) => {
    const g = allGroups.find((x) => x.key === k);
    if (!g) return;
    const refs = pickable(g);
    const all = refs.length > 0 && refs.every((r) => picked.has(r));
    setPicked((s) => { const n = new Set(s); refs.forEach((r) => { if (all) n.delete(r); else n.add(r); }); return n; });
  };
  // a step no longer in the plan (pushed, removed) is forgotten; a function with all its steps picked counts as one
  const shiftRefs = v.lines.filter((l) => picked.has(l.ref) && !l.removed && !l.closed).map((l) => l.ref);
  const wholeGroups = allGroups.filter((g) => pickable(g).length > 0 && pickOf(g) === 'all');
  const inWhole = new Set(wholeGroups.flatMap(pickable));
  const loneSteps = shiftRefs.filter((r) => !inWhole.has(r)).length;
  const pickedText = [wholeGroups.length > 0 && plural(wholeGroups.length, 'function'), loneSteps > 0 && plural(loneSteps, 'step')]
    .filter(Boolean).join(', ');
  const rename = (k: string, to: string) => {
    const g = allGroups.find((x) => x.key === k);
    if (!g) return;
    const body = g.row ? { row_id: g.row.id, name: to }
      : { issue_keys: g.lines.filter((l) => l.issue_key != null && !l.closed).map((l) => l.issue_key ?? ''), name: to };
    renaming.mutateAsync(body).then(() => toast(g.row ? `Renamed to ${to}` : `Renamed to ${to}: its sub-tasks take the name with the push`), fail);
  };
  // a function moved to the place of another of its sub-phase; every one of them is sent, those a filter hides too
  const subOf = (k?: string) => tree.flatMap((t) => t.subs).find((s) => s.groups.some((g) => g.key === k));
  const move = (k: string, target: string) => {
    const keys = subOf(k)?.groups ?? [];
    const g = keys.find((x) => x.key === k);
    const to = keys.find((x) => x.key === target);
    if (!g || !to || g === to) return;
    // a row by a line of its own, a function in Jira by its first sub-task
    const refs = movedTo(keys, g, to).flatMap((x) => (x.lines.find((l) => l.row_id != null) ?? x.lines[0])?.ref ?? []);
    order.save.mutateAsync(refs).catch(fail);
  };
  // the function being dragged and the row marked as where it would land: on the rows themselves (attributes React does not
  // render), so dragging over the matrix renders nothing again
  const dragged = useRef<string | null>(null);
  const markDrop = (tr: HTMLElement | null, side: 'before' | 'after') => {
    scroller.current?.querySelectorAll<HTMLElement>('tr[data-drop]').forEach((x) => { if (x !== tr) delete x.dataset.drop; });
    if (tr && tr.dataset.drop !== side) tr.dataset.drop = side;
  };
  const endDrag = () => {
    dragged.current = null;
    markDrop(null, 'before');
    scroller.current?.querySelectorAll<HTMLElement>('tr[data-dragging]').forEach((x) => { delete x.dataset.dragging; });
  };
  const drag = (e: DragEvent, k: string) => {
    dragged.current = k;
    const tr = e.currentTarget.closest('tr');
    if (tr) tr.dataset.dragging = '';
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', k);
    const cell = tr?.querySelector('th');
    if (cell) e.dataTransfer.setDragImage(cell, 24, 14);
  };
  /** The function whose rows the pointer is on, when the one dragged can take its place. */
  const dropOn = (e: DragEvent): { sub: Sub; g: Group } | null => {
    const k = dragged.current;
    const tr = e.target instanceof Element ? e.target.closest<HTMLElement>('tr') : null;
    const sub = k ? subOf(k) : undefined;
    const g = tr && sub?.groups.find((x) => x.key === tr.dataset.fn || x.lines.some((l) => l.ref === tr.dataset.ref));
    return sub && g && g.key !== k ? { sub, g } : null;
  };
  // on dragenter too: a drop right after the pointer comes to a row, before any dragover there, is refused without it
  const dragOver = (e: DragEvent) => {
    if (!dragged.current) return;
    const at = dropOn(e);
    if (!at) { markDrop(null, 'before'); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const { sub, g } = at;
    const rows = [...(scroller.current?.querySelectorAll<HTMLElement>('tbody tr') ?? [])]
      .filter((tr) => tr.dataset.fn === g.key || g.lines.some((l) => l.ref === tr.dataset.ref));
    // it takes the place of the one it is on: below it coming from above, above it coming from below
    const down = sub.groups.findIndex((x) => x.key === dragged.current) < sub.groups.indexOf(g);
    markDrop((down ? rows.at(-1) : rows[0]) ?? null, down ? 'after' : 'before');
  };
  const drop = (e: DragEvent) => {
    const at = dropOn(e);
    const k = dragged.current;
    if (at && k) { e.preventDefault(); move(k, at.g.key); }
    endDrag();
  };
  const shiftBy = Math.min(366, Math.max(1, Math.round(Number(by)) || 1));
  const shiftPicked = () => {
    shift.mutateAsync({ refs: shiftRefs, days: way === 'later' ? shiftBy : -shiftBy }).then(() => {
      toast(`Shifted ${pickedText} ${plural(shiftBy, 'working day')} ${way}`);
      setPicked(new Set());
    }, fail);
  };

  const fold = (k: string) => setFolded((f) => { const n = new Set(f); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // today's column just right of the columns that stay (measured on screen: the sticky ones move with the scroll)
  const toToday = (behavior: ScrollBehavior = 'smooth') => {
    const sc = scroller.current;
    const th = sc?.querySelector<HTMLElement>('th.pm-today');
    const edge = sc?.querySelector<HTMLElement>('thead .pm-c4');
    if (!sc || !th || !edge) return;
    sc.scrollTo({ left: Math.max(0, sc.scrollLeft + th.getBoundingClientRect().left - edge.getBoundingClientRect().right - 8), behavior });
  };
  const todayShown = !!today && days.includes(today);

  // the widths of the matrix's columns as its header has them, for the effort above to line its days up with
  useLayoutEffect(() => {
    const sc = scroller.current;
    const row = sc?.querySelector('thead tr');
    if (!sc || !row) return;
    const ths = [...row.children] as HTMLElement[];
    const read = () => {
      const w = ths.map((th) => th.getBoundingClientRect().width);
      setCols((c) => (c.length === w.length && c.every((x, i) => Math.abs(x - w[i]) < 0.5) ? c : w));
      setGutter(sc.offsetWidth - sc.clientWidth);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ths.forEach((th) => ro.observe(th));
    ro.observe(sc); // its scrollbar comes and goes with the rows shown
    return () => ro.disconnect();
  }, [days, full]); // other columns: other header cells to measure
  // one scrolls the other's days. The scroll a sync causes (the side still where the sync put it) is not followed back: it lags a
  // smooth scroll (Today) and would cut it short. Within a pixel is the same (a scroll lands on half pixels).
  const synced = useRef<{ el: HTMLDivElement; left: number } | null>(null);
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (!from || !to) return;
    const s = synced.current;
    if (s && s.el === from && Math.abs(from.scrollLeft - s.left) < 1) return;
    if (Math.abs(to.scrollLeft - from.scrollLeft) < 1) return;
    to.scrollLeft = from.scrollLeft;
    synced.current = { el: to, left: to.scrollLeft };
  };
  useLayoutEffect(() => follow(scroller.current, effort.current), [cols, effortOpen]);
  // days added or taken away before the first one (Show done): the ones in view stay in view
  const shownDays = useRef(days);
  const scrolled = useRef(0); // read on scroll: with fewer columns the browser has cut scrollLeft short before this runs
  useLayoutEffect(() => {
    const was = shownDays.current;
    shownDays.current = days;
    const sc = scroller.current;
    const w = sc?.querySelector('thead .pm-day')?.getBoundingClientRect().width ?? 0;
    if (!sc || !w || !was.length || !days.length) return;
    const added = days.indexOf(was[0]);
    const gone = was.indexOf(days[0]);
    const by = added > 0 ? added : gone > 0 ? -gone : 0;
    if (!by) return;
    const to = Math.max(0, scrolled.current + by * w);
    for (const el of [sc, effort.current]) if (el) el.scrollLeft = to; // both, so neither pulls the other back
  }, [days]);
  // a new From / To opens the days at their first one: kept where they were (on today), the range would start off screen. A To
  // after the plan's days, with no From, opens them at the last one instead: the days asked for
  const range = useRef(`${from}|${to}`);
  useLayoutEffect(() => {
    if (range.current === `${from}|${to}`) return;
    range.current = `${from}|${to}`;
    const atEnd = !from && to > spanEnd;
    for (const el of [scroller.current, effort.current]) if (el) el.scrollLeft = atEnd ? el.scrollWidth : 0;
  }, [from, to, spanEnd]);
  // the days open on today: once, when the matrix is first measured and today is known, unless it shows already
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (opened.current || !cols.length || !today) return;
    opened.current = true;
    const sc = scroller.current;
    const th = sc?.querySelector<HTMLElement>('th.pm-today');
    if (sc && th && th.getBoundingClientRect().right > sc.getBoundingClientRect().right) toToday('auto');
  }, [cols, today]);

  // a line asked for (from the table of what stands before the push): its levels unfold, the filters go when they hide it,
  // then it scrolls into view
  const [goal, setGoal] = useState<string | null>(null);
  const foldsOf = (ref: string) => {
    const l = v.lines.find((x) => x.ref === ref);
    if (!l) return [];
    // a line of a row shows under the row's phase and Task, a sub-task linked to it too
    const r = open.find((x) => x.id === l.row_id || x.id === l.linked_row_id);
    const phase = r ? r.phase : l.phase;
    return [`phase:${phase}`, `sub:${phase}:${r ? r.subphase : l.subphase}`, r ? `row:${r.id}` : `jira:${l.phase}:${l.subphase}:${l.function}`];
  };
  const goTo = useRef(foldsOf);
  useLayoutEffect(() => { goTo.current = foldsOf; });
  useEffect(() => {
    const go = (e: Event) => {
      const ref = (e as CustomEvent<string>).detail;
      const keys = goTo.current(ref);
      setFolded((f) => new Set([...f].filter((k) => !keys.includes(k))));
      setGoal(ref);
    };
    window.addEventListener(GO_TO_LINE, go);
    return () => window.removeEventListener(GO_TO_LINE, go);
  }, []);
  useEffect(() => {
    if (!goal) return;
    const tr = scroller.current?.querySelector<HTMLElement>(`tr[data-ref="${CSS.escape(goal)}"]`);
    if (!tr) {
      if (hiding) clearHiding(); // hidden by a filter: shown once they are cleared (the days shown hide no line)
      else setGoal(null);
      return;
    }
    setGoal(null);
    tr.scrollIntoView({ block: 'center' });
    // an attribute React does not render, so a render meanwhile keeps it
    tr.dataset.flash = '';
    window.setTimeout(() => { delete tr.dataset.flash; }, 1600);
  }, [goal, hiding]);

  const deleteStep = (l: MatrixLine) => { if (l.row_id != null) del.mutateAsync({ rowId: l.row_id, step: l.step }).catch(fail); };

  // what the step lines ask of the matrix: one object for its whole life, calling the handlers of the last render, so a line
  // renders again only when its own data changes
  const latest = useRef<LineActions | null>(null);
  useLayoutEffect(() => {
    latest.current = { sendCell, sendStep, sendJira, deleteStep, assign, togglePick, pickAll, rename, openTicket, fold, move, drag };
  });
  const [actions] = useState<LineActions>(() => ({
    sendCell: (l, day, hours) => latest.current?.sendCell(l, day, hours) ?? Promise.resolve(),
    sendStep: (l, p) => latest.current?.sendStep(l, p) ?? Promise.resolve(),
    sendJira: (key, total, pic) => latest.current?.sendJira(key, total, pic) ?? Promise.resolve(),
    deleteStep: (l) => latest.current?.deleteStep(l),
    assign: (r, slot, id) => latest.current?.assign(r, slot, id),
    togglePick: (key) => latest.current?.togglePick(key),
    pickAll: (key) => latest.current?.pickAll(key),
    rename: (key, to) => latest.current?.rename(key, to),
    openTicket: (key) => latest.current?.openTicket(key),
    fold: (key) => latest.current?.fold(key),
    move: (key, target) => latest.current?.move(key, target),
    drag: (e, key) => latest.current?.drag(e, key),
  }));
  // the marks of each line, kept as they were while they do not change (a select is shared structurally)
  const marks = useQuery({ ...detailPlanQuery(epic), select: lineMarks }).data;


  // what a folded level sums: its lines, the Done ones only while they show
  const linesOf = (gs: Group[]) => gs.flatMap((g) => g.lines).filter((l) => showDone || !l.closed);
  const groupRow = (g: Group, prev?: string, next?: string) => (
      <GroupRow key={g.key} k={g.key} name={g.name} row={g.row} lines={linesOf([g])} closed={folded.has(g.key)} pick={pickOf(g)} admin={admin}
        renamable={!!g.row || g.lines.some((l) => l.issue_key != null && !l.closed)}
        issues={g.row ? rowIssues(g.row) : []} warnings={[]} prev={prev} next={next}
        days={days} today={today} full={full} />
  );

  const line = (l: MatrixLine, alone = false, k?: string, prev?: string, next?: string) => (
    <StepLine key={l.ref} l={l} row={rowOf(l)} hand={v.by_hand.find((y) => y.row_id === l.row_id)} marks={marks?.[l.ref]} days={days} today={today}
      admin={admin} picked={picked.has(l.ref)} people={people} deleting={del.isPending} alone={alone} k={k} prev={prev} next={next} full={full} />
  );

  const body: ReactNode[] = [];
  for (const { phase: p, subs } of tree) {
    // a function, a Task or a phase with no line shown (filtered, or all Done) is left out; one with no line at all shows unless
    // a filter is on. The counts are of what shows.
    const vis = subs.map((s) => ({ s, gs: s.groups.map((g) => ({ g, ls: shownLines(g) })).filter((x) => x.ls.length || (!filtering && !x.g.lines.length)) }))
      .filter((x) => x.gs.length);
    if (!vis.length) continue;
    const pClosed = folded.has(`phase:${p}`);
    const fns = vis.reduce((a, x) => a + x.gs.length, 0);
    body.push(
      <LevelRow key={`phase:${p}`} level="phase" k={`phase:${p}`} name={p} count={plural(fns, 'function')}
        meta="" late={false}
        warnings={[]} lines={linesOf(subs.flatMap((s) => s.groups))} closed={pClosed} days={days} today={today} full={full} />,
    );
    if (pClosed) continue;
    for (const { s, gs } of vis) {
      const sClosed = folded.has(s.key);
      body.push(
        <LevelRow key={s.key} level="sub" k={s.key} name={s.name} count={plural(gs.length, 'function')}
          meta={`${f2(s.groups.flatMap((g) => g.lines).filter(counts).reduce((a, l) => a + l.plan_estimate_h, 0))}h estimated`} late={false}
          warnings={[]} lines={linesOf(s.groups)} closed={sClosed} days={days} today={today} full={full} />,
      );
      if (sClosed) continue;
      gs.forEach(({ g, ls }, i) => {
        const [prev, next] = [gs[i - 1]?.g.key, gs[i + 1]?.g.key]; // among those that show
        // a function in Jira without steps is its one sub-task: one line, no function row above it
        if (!g.row && g.lines.length === 1 && g.lines[0].step == null) {
          body.push(line(g.lines[0], true, g.key, prev, next));
          return;
        }
        body.push(groupRow(g, prev, next));
        if (!folded.has(g.key)) body.push(...ls.map((l) => line(l)));
      });
    }
  }
  const footLines = tree.flatMap((t) => t.subs.flatMap((s) => s.groups.flatMap((g) => shownLines(g)))).filter(counts);
  const storyOptions = tree.flatMap((t) => t.subs.flatMap((s) => s.groups.map((g): [string, string, string] => [g.key, `${s.name} · ${g.name}`, stories.has(g.key) ? 'on' : ''])));
  const picOptions: [string, string, string][] = [['', 'Unassigned', pics.has('') ? 'on' : ''],
    ...people.map((m): [string, string, string] => [m.id, m.name, pics.has(m.id) ? 'on' : ''])];

  return (
    <LineActionsContext value={actions}>
      <div className="pm-toolbar">
        {start}
        {v.lines.length > 0 && (
          <PlanHealth v={v} name={personName} onStatus={(st) => showOnly(() => setStatuses(new Set([st])))}
            onMember={(m) => showOnly(() => setPics(new Set([m])))} />
        )}
        <span className="spacer" />
        {end}
      </div>
      {intro}
      <EffortDays v={v} name={personName} days={days} today={today} cols={cols} gutter={gutter} scroller={effort} full={full}
        open={effortOpen} setOpen={setEffortOpen} onScroll={() => follow(effort.current, scroller.current)} />
      <section ref={matrix} className={`card pm${full ? '' : ' pm-compact'}`} aria-label="Detail plan matrix">
        <div className="pm-bar pm-head-bar" role="search" aria-label="Filter the plan">
          <span className="pm-bar-t">Plan by day</span>
          <InfoTip label="How to read the plan">
            <span className="pm-tip-r"><span className="pm-k hand">4</span><span><b>Typed by hand</b>Auto allocate keeps it.</span></span>
            <span className="pm-tip-r"><span className="pm-k red"><Icon name="circle-alert" size={12} /></span><span><b>Blocks the push</b>Out of step order, or hours not planned yet (Not yet plan), on a line the push sends.</span></span>
            <span className="pm-tip-r"><span className="pm-k warn"><Icon name="triangle-alert" size={12} /></span><span><b>A warning: the push goes ahead</b>Above the working hours of the day; or Jira&apos;s plan of a sub-task the push does not send, out of step order or not planned yet (changing it here sends it).</span></span>
            <span className="pm-tip-r"><span className="pm-k lock">1.5h</span><span><b>Logged</b>Shown under the plan of its day.</span></span>
            <span className="pm-tip-r"><span className="pm-k today">{today ? Number(today.slice(8)) : ''}</span><span><b>Today</b>The framed column.</span></span>
          </InfoTip>
          <label className="pm-search">
            <Icon name="search" size={14} />
            <input ref={search} type="search" placeholder="Search steps or functions" aria-label="Search steps or functions" value={q} onChange={(e) => setQ(e.target.value)} />
            <kbd>Ctrl K</kbd>
          </label>
          <FilterMenu label="PIC" picked={pics.size} options={picOptions} toggle={toggleIn(setPics)} clear={() => setPics(new Set())} />
          <FilterMenu label="Status" picked={statuses.size} options={STATUS.map(([k, t]): [string, string, string] => [k, t, statuses.has(k) ? 'on' : ''])}
            toggle={toggleIn(setStatuses)} clear={() => setStatuses(new Set())} />
          <FilterMenu label="Function" picked={stories.size} options={storyOptions} toggle={toggleIn(setStories)} clear={() => setStories(new Set())} />
          <FilterMenu label="More filters" icon="sliders-horizontal" picked={(from ? 1 : 0) + (to ? 1 : 0) + (showDone ? 1 : 0)} wide>
            <span className="pm-mh"><Icon name="calendar" size={13} />Days shown</span>
            <DateField size="sm" label="From" value={from} onChange={setFrom} min={span[0]} max={to || spanEnd} />
            <DateField size="sm" label="To" value={to} onChange={changeTo} min={from || span[0]} max={ahead.at(-1) ?? spanEnd}
              title="A day after the plan's last one opens the days up to it, at most 366 days after today" />
            {doneCount > 0 && (
              <label className="pm-opt" title="Done: Resolved or Closed in Jira. Only their planned hours per day can change here">
                <input type="checkbox" checked={showDone} onChange={() => setShowDone(!showDone)} />{`Show done (${doneCount})`}
              </label>
            )}
          </FilterMenu>
          {filtering && <span className="pm-count" aria-live="polite">{`${matched} of ${total} steps`}</span>}
          {filtering && <button type="button" className="pm-clear" onClick={clearAll}><Icon name="rotate-ccw" size={13} />Clear all</button>}
          <span className="spacer" />
          {allGroups.length > 0 && (
            <>
              <button type="button" className="pm-pill" onClick={() => toToday()} disabled={!todayShown}
                title={todayShown ? 'Scroll the days back to today' : 'Today is not among the days shown'}><Icon name="locate-fixed" size={13} />Today</button>
              <FilterMenu label="View" icon="eye" picked={0} right>
                {(close) => (
                  <>
                    <button type="button" className="pm-opt" onClick={() => { setFolded(new Set()); close(); }}><Icon name="chevrons-up-down" size={14} />Expand all</button>
                    <button type="button" className="pm-opt" onClick={() => { setFolded(new Set(allGroups.map((g) => g.key))); close(); }}><Icon name="chevrons-down-up" size={14} />Collapse all</button>
                    <hr className="pm-menu-sep" />
                    <label className="pm-opt" title="Planned, Start, End and Actual remaining besides the columns planning needs">
                      <input type="checkbox" checked={full} onChange={() => setFull(!full)} />All columns
                    </label>
                  </>
                )}
              </FilterMenu>
            </>
          )}
        </div>
        {shiftRefs.length > 0 && (
          <div className="pm-shift" role="group" aria-label="Picked functions and steps">
            <span className="pm-count">{`${pickedText} selected`}</span>
            <span>Shift</span>
            <input type="number" className="pm-shift-n" aria-label="Working days" min={1} max={366} value={by}
              onChange={(e) => setBy(e.target.value)} onBlur={() => setBy(String(shiftBy))} />
            <span>working days</span>
            <select className="pm-shift-way" aria-label="Direction" value={way} onChange={(e) => setWay(e.target.value === 'earlier' ? 'earlier' : 'later')}>
              <option value="later">later</option>
              <option value="earlier">earlier</option>
            </select>
            <Button size="sm" disabled={shift.isPending || shiftRefs.length === 0} onClick={shiftPicked}>Shift</Button>
            <span className="pm-tsep" aria-hidden="true" />
            <PushFlow epic={epic} v={plan} name={name} body={{ refs: shiftRefs, force: false }} label="Push" icon="upload" size="sm" check
              title="Push the picked functions and steps to Jira" onDone={() => setPicked(new Set())} />
            <Button size="sm" appearance="subtle" onClick={() => setPicked(new Set())}>Cancel</Button>
          </div>
        )}
        <div className="pm-scroll" ref={scroller} onScroll={(e) => { scrolled.current = e.currentTarget.scrollLeft; follow(scroller.current, effort.current); }}>
          <table className="pm-table">
            <thead>
              <tr className="pm-head">
                <th scope="col" className="pm-c0">Step · sub-task</th>
                <th scope="col" className="pm-c1">PIC</th>
                <th scope="col" className="pm-c2">Plan Estimation</th>
                {full && <th scope="col" className="pm-c3">Planned</th>}
                <th scope="col" className="pm-c4">Not yet plan</th>
                {full && (
                  <>
                    <th scope="col" className="pm-c5">Start</th>
                    <th scope="col" className="pm-c6">End</th>
                    <th scope="col" className="pm-c7" title="Remaining Estimate in Jira now (Forecast estimation), for reference: the plan does not use it">Actual remaining</th>
                  </>
                )}
                {days.map((d) => (
                  <th key={d} scope="col" aria-label={d} className={`pm-day${d === today ? ' pm-today' : ''}`}>
                    <span className="pm-wd">{d === today ? 'Today' : weekday(d)}</span><span className="pm-dn">{dm(d)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody onDragEnter={dragOver} onDragOver={dragOver} onDrop={drop} onDragEnd={endDrag}>
              {phases.length === 0 && (
                <tr><td colSpan={lead + days.length} className="empty-row" style={{ fontSize: 13 }}>Nothing to plan yet: add a function or a task.</td></tr>
              )}
              {phases.length > 0 && matched === 0 && (
                <tr><td colSpan={lead + days.length} className="empty-row" style={{ fontSize: 13 }}>
                  {filtering ? 'No step matches the filters.' : doneCount > 0 ? 'Every step is done: More filters › Show done shows them.' : 'No step to show.'}
                </td></tr>
              )}
              {body}
            </tbody>
            {footLines.length > 0 && (
              <tfoot>
                <FootRow lines={footLines} days={days} today={today} full={full} />
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </LineActionsContext>
  );
}
