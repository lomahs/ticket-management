import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Fragment, useId, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { useJiraWrite, useMemberMap, useMeta } from '../../../shared/api/queries';
import { Button, DateField, Icon, IconButton } from '../../../shared/ds';
import { add, dayDiff, dm, dow, f2, hrs, mondayOf, WDN, ymd } from '../../../shared/format/dates';
import { HOLIDAY_BG, LEAVE, OTHER_STEP, STEPS, dayHeadStyle, hatch, mix, statusOf } from '../../../shared/format/labels';
import { taskTitle } from '../../../shared/format/task';
import { useAnkenScope } from '../../../shared/state/anken';
import { useOpenTicket, useProvideTicketBack, useTicketKey } from '../../../shared/state/ticket';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { Avatar, av, PageHead, Seg } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { functionOfQuery, planningPreviewQuery, planningQuery, usePushPlan } from '../api';
import { clusterByFunction, stripes } from '../model/clusters';
import { layoutLanes, startForDrop } from '../model/lanes';
import { usePendingMoves } from '../model/pending';
import { FunctionPanel, ganttColor, type PlanOf } from './FunctionPanel';
import { PlanningTabs } from './PlanningTabs';

const route = getRouteApi('/app/planning');
const LANE_H = 32;

export function PlanningPage() {
  const meta = useMeta();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const today = meta.data?.today;
  const start = mondayOf(search.start ?? today ?? new Date().toISOString().slice(0, 10));
  const weeks = search.weeks ?? 2;
  const hidden = (search.hide ?? '').split(',').filter(Boolean);
  const setSearch = (p: Partial<{ start: string; weeks: 1 | 2; hide: string }>) =>
    navigate({ search: (prev) => ({ ...prev, ...p, hide: p.hide !== undefined ? p.hide || undefined : prev.hide }) });
  const { anken } = useAnkenScope();
  const view = useQuery(planningQuery(start, weeks, anken));
  const last = add(start, weeks * 7 - 1);

  return (
    <div className="pg-page">
      <PageHead named title="Planning" tabs={<PlanningTabs at="/planning" />} />
      <Planning key={anken} view={view} start={start} hidden={(view.data?.projects.length ?? 0) > 1 ? hidden : []}
        setHidden={(h) => setSearch({ hide: h.join(',') })}
        range={(
          <>
            <div className="pg-nav">
              <IconButton icon="chevron-left" label="Previous" appearance="secondary" size="sm" onClick={() => setSearch({ start: add(start, -weeks * 7) })} />
              <Button appearance="secondary" size="sm" onClick={() => setSearch({ start: undefined })}>Today</Button>
              <IconButton icon="chevron-right" label="Next" appearance="secondary" size="sm" onClick={() => setSearch({ start: add(start, weeks * 7) })} />
            </div>
            <div className="pg-range">
              <DateField size="sm" value={start} aria-label="Start date" title="Start date (snaps to Monday)"
                onChange={(v) => v && setSearch({ start: mondayOf(v) })} style={{ width: 144 }} />
              <span className="muted">– {start.slice(0, 4) === last.slice(0, 4) ? dm(last) : ymd(last)}</span>
            </div>
            <Seg label="Weeks shown" items={[['1', '1 week'], ['2', '2 weeks']]} value={String(weeks)}
              onPick={(n) => setSearch({ weeks: n === '1' ? 1 : 2 })} />
          </>
        )}
        fn={search.fn} setFn={(fn) => navigate({ search: (prev) => ({ ...prev, fn: fn ?? undefined }) })}
        closeAll={() => navigate({ search: (prev) => ({ ...prev, fn: undefined, ticket: undefined }) })} />
    </div>
  );
}

/** Blocks of one function that share a day are merged; tickets without a function stay apart. */
const fnGroup = (c: Schemas['TaskCard']) => (c.function_id ? `${c.epic_key}|${c.task_key}|${c.function_id}` : null);
const stepOrder = (k?: string | null) => { const i = STEPS.findIndex((s) => s.k === k); return i < 0 ? STEPS.length : i; };

type DragItem = { key: string; start: string; from: { start: string; member_id: string | null } };

/**
 * @param fn       a sub-task key: its function is open in the side panel
 * @param closeAll closes the ticket panel and the function panel together
 */
function Planning({ view, start, range, hidden, setHidden, fn, setFn, closeAll }: {
  view: UseQueryResult<Schemas['PlanningView']>; start: string; range: ReactNode; hidden: string[]; setHidden: (h: string[]) => void;
  fn?: string; setFn: (fn: string | null) => void; closeAll: () => void;
}) {
  const v = view.data;
  const members = useMemberMap();
  const open = useOpenTicket();
  const { ok: canWrite, off } = useJiraWrite('planning', 'planningPush');
  const { anken } = useAnkenScope();
  const { moves, set, revert, clear } = usePendingMoves(anken);
  const preview = useQuery(planningPreviewQuery(start, moves, anken));
  const push = usePushPlan(anken);
  const unavailable = moves.length ? preview.data?.unavailable ?? [] : [];
  const ready = preview.isSuccess && !preview.isFetching && !preview.isPlaceholderData && !unavailable.length
    && preview.data.changes.length === moves.length && preview.data.changes.every((c, i) => c.key === moves[i].key);
  const [dropRow, setDropRow] = useState<string | null>(null);
  const drag = useRef<{ items: DragItem[]; grab: number; start: string } | null>(null);
  const ticketKey = useTicketKey();
  const fnQ = useQuery(functionOfQuery(fn ?? ''));
  const fnKeys = new Set((fnQ.data?.steps ?? []).flatMap((c) => (c ? [c.key] : [])));
  // A ticket opened from the function panel can go back to it: the panel stays in the URL behind the ticket.
  useProvideTicketBack(fn && ticketKey ? { label: 'Back to function', back: () => open(null), close: closeAll } : null);

  const days = (v?.days ?? []).map((d) => d.date);
  const C = Math.max(1, days.length);
  const pc = (n: number) => ((n / C) * 100).toFixed(4) + '%';
  const changes = moves.length ? preview.data?.changes ?? [] : [];
  const panelTrigger = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!fn && panelTrigger.current) {
      panelTrigger.current.focus({ preventScroll: true });
      panelTrigger.current = null;
    }
  }, [fn]);
  const reviewId = useId();
  const [review, setReview] = useState(false);
  const blocked = preview.isError || unavailable.length > 0;
  const [wasBlocked, setWasBlocked] = useState(false);
  if (blocked !== wasBlocked) {
    setWasBlocked(blocked);
    if (blocked) setReview(true);
  }
  if (!moves.length && review) setReview(false);
  const warnings = changes.filter((change) => change.day_off.length).length;
  const moved = Object.fromEntries(changes.map((c) => [c.key, c]));
  const capacity = (moves.length && preview.data ? preview.data.capacity : v?.capacity ?? []);

  // Items with pending moves are drawn where they will land (dates from the server preview).
  const allBlocks = (v?.rows ?? []).flatMap((r) => r.items.map((b) => ({ b, member: r.member_id })));
  const placed = (memberId: string) => allBlocks
    .map(({ b, member }) => {
      const m = moved[b.card.key];
      return { b, member: m ? m.to_member : member, start: m ? m.to_start : b.card.planned_start!, end: m ? m.to_end : b.card.planned_end!, pend: !!m };
    })
    .filter((x) => x.member === memberId && !hidden.includes(x.b.card.project) && v != null && x.end >= v.start && x.start <= v.end);

  const onDrop = (e: DragEvent<HTMLDivElement>, memberId: string) => {
    e.preventDefault();
    const d = drag.current;
    drag.current = null;
    setDropRow(null);
    if (!d || push.isPending) return;
    const r = e.currentTarget.getBoundingClientRect();
    const col = Math.floor(((e.clientX - r.left) / r.width) * C);
    // a merged block moves all its tickets by the same number of days
    const shift = dayDiff(d.start, startForDrop(days, col, d.start, d.grab));
    d.items.forEach((it) => set({ key: it.key, start: add(it.start, shift), member_id: memberId }, it.from));
  };
  const pushAll = () => push.mutate(moves, { onError: () => setReview(true) });
  const ti = v?.days.findIndex((d) => d.is_today) ?? -1;
  const today = useMeta().data?.today;
  const weekGroups = [...new Set(days.map((d) => mondayOf(d)))].map((ws) => ({ ws, n: days.filter((d) => mondayOf(d) === ws).length }));
  const name = (id?: string | null) => (id ? members[id]?.name ?? id : '–');
  const planOf: PlanOf = (c) => {
    const m = moved[c.key];
    return m ? { start: m.to_start, end: m.to_end, pend: true } : { start: c.planned_start, end: c.planned_end, pend: false };
  };

  return (
    <>
      <section className="card card-clip" aria-label="Gantt by member">
        <div className="pg-toolbar">
          {range}
          <span className="spacer" />
          <InfoButton className="pg-legend-button" label="Legend" align="end" tipClassName="pm-tip pg-legend"
            visibleLabel={<>Legend <Icon name="info" size={16} /></>}>
            <span className="pg-legend-items">
              {STEPS.map((s) => <span key={s.k}><span className="swatch" style={{ background: ganttColor(s.k) }} />{s.label}</span>)}
              <span><span className="swatch" style={{ background: ganttColor() }} />{OTHER_STEP.label}</span>
              <span><span className="pg-actual-key" />Actual</span>
              <span><span className="pg-actual-key late" />Actual past plan</span>
              <span><span className="swatch" style={{ background: HOLIDAY_BG }} />Holiday (VN / JP)</span>
              <span><span className="swatch" style={{ background: hatch(LEAVE.full.c) }} />Leave</span>
            </span>
            <span>{canWrite ? 'Drag a block to change dates or reassign it. Review changes before pushing to Jira.' : off}</span>
          </InfoButton>
          {v && v.projects.length > 1 && (
            <div className="pg-projects" role="group" aria-label="Projects">
              {v.projects.map((k) => {
                const hide = hidden.includes(k);
                return (
                  <button type="button" key={k} aria-pressed={!hide} onClick={() => setHidden(hide ? hidden.filter((x) => x !== k) : [...hidden, k])}>
                    <Icon name={hide ? 'eye-off' : 'eye'} size={14} />{k}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {view.isPending ? <Loading /> : view.isError ? <QueryError error={view.error} /> : v && (
          <div className="pg-scroll">
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 720 }}>
              <div className="pg-lane">
                <div style={{ width: 120, flex: 'none', boxSizing: 'border-box', borderRight: '1px solid var(--border-subtle)', padding: '8px 12px', display: 'flex', alignItems: 'flex-end', fontSize: 11, color: 'var(--text-muted)' }}>Member</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="pg-strip">
                    {weekGroups.map((w) => (
                      <div key={w.ws} style={{ width: pc(w.n), boxSizing: 'border-box', flex: 'none', padding: '6px 8px', borderLeft: '1px solid var(--border-subtle)', font: '600 11px/1 var(--font-text)', color: 'var(--text-heading)', whiteSpace: 'nowrap', overflow: 'hidden' }}>
                        {dm(w.ws)} – {dm(add(w.ws, 6))}
                      </div>
                    ))}
                  </div>
                  <div className="pg-strip">
                    {v.days.map((d) => {
                      const h = dayHeadStyle(d);
                      return (
                        <div key={d.date} className="day-head" title={h.tip} style={{ width: pc(1), flex: 'none', padding: '3px 0 5px', background: h.bg, color: h.fg }}>
                          <div>{WDN[dow(d.date)]}</div><div className="n" style={{ fontWeight: h.fw }}>{d.date.slice(8, 10)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              {v.rows.map((r) => {
                const m = av(members[r.member_id], r.member_id);
                const items = placed(r.member_id);
                const clusters = clusterByFunction(items.map((x) => ({ ...x, key: x.b.card.key, group: fnGroup(x.b.card), order: stepOrder(x.b.card.step) })));
                const { blocks, lanes } = layoutLanes(clusters, days);
                const byKey = Object.fromEntries(clusters.map((cl) => [cl.key, cl]));
                return (
                  <div key={r.member_id} className="pg-lane">
                    <div style={{ width: 120, flex: 'none', boxSizing: 'border-box', borderRight: '1px solid var(--border-subtle)', padding: 10, display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                      <Avatar a={m} size={22} />
                      <div style={{ minWidth: 0 }}>
                        <div className="ellipsis" style={{ fontWeight: 600, color: 'var(--text-heading)' }}>{m.name}</div>
                        <div className="ellipsis" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{members[r.member_id]?.role ?? 'No role'}{members[r.member_id]?.external ? ' · client' : ''}</div>
                      </div>
                    </div>
                    <div
                      aria-label={`${m.name} plan`}
                      onDragOver={(e) => { e.preventDefault(); if (dropRow !== r.member_id) setDropRow(r.member_id); }}
                      onDrop={(e) => onDrop(e, r.member_id)}
                      className="pg-track" data-drop={dropRow === r.member_id || undefined}
                      style={{ minHeight: lanes * LANE_H + 12 }}
                    >
                      <div style={{ position: 'absolute', inset: 0, display: 'flex', pointerEvents: 'none' }}>
                        {r.days.map((c) => {
                          const bg = c.kind === 'holiday' ? HOLIDAY_BG
                            : c.kind === 'leave' ? hatch(LEAVE[c.tentative ? 'fullTent' : 'full'].c) + ',' + mix(LEAVE.full.c, 12)
                            : c.kind === 'leave_half' ? `linear-gradient(to bottom,${mix(LEAVE[c.tentative ? 'halfTent' : 'half'].c, 30)} 50%,transparent 50%)`
                            : v.days.find((d) => d.date === c.date)?.is_today ? 'var(--surface-tint)' : v.days.find((d) => d.date === c.date)?.extra_note ? mix(STEPS[0].color, 8) : 'transparent';
                          return <div key={c.date} title={`${dm(c.date)}${c.label ? ' · ' + c.label : ''}`} style={{ width: pc(1), boxSizing: 'border-box', flex: 'none', borderLeft: '1px solid var(--border-subtle)', background: bg }} />;
                        })}
                      </div>
                      {ti >= 0 && <div style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${pc(ti + 0.5)} - 1px)`, width: 2, background: 'var(--hl-red-fg)', opacity: 0.5, pointerEvents: 'none' }} />}
                      {blocks.map((bl) => {
                        const cl = byKey[bl.key];
                        const c = cl.items[0].b.card;
                        const top = 6 + bl.lane * LANE_H;
                        // a ticket not done yet has no actual end: its bar runs up to today
                        const acts = cl.items.flatMap(({ b: { card: k } }) => {
                          const end = k.actual_end ?? (k.actual_start && today ? (today > k.actual_start ? today : k.actual_start) : null);
                          return k.actual_start && end ? [{ start: k.actual_start, end, late: k.schedule.finish === 'overdue' || k.schedule.finish === 'late_finish' }] : [];
                        });
                        const actStart = acts.map((a) => a.start).sort()[0];
                        const actEnd = acts.map((a) => a.end).sort().at(-1);
                        const act = actStart && actEnd && actEnd >= v.start && actStart <= v.end
                          ? layoutLanes([{ key: 'a', start: actStart, end: actEnd }], days).blocks[0] : undefined;
                        const actLate = acts.some((a) => a.late);
                        const pend = cl.items.some((x) => x.pend);
                        const tip = cl.items.map(({ b: { card: k, color_step }, start, end, pend: p }) => `${k.key} · ${k.summary}\n${STEPS.find((s) => s.k === color_step)?.label ?? OTHER_STEP.label} · ${k.project}\n`
                          + `Plan ${dm(start)} – ${dm(end)}\n${k.actual_start ? `Actual ${dm(k.actual_start)} – ${k.actual_end ? dm(k.actual_end) : 'in progress'}` : 'Actual: not started'}\n`
                          + `${f2(k.logged_h)} / ${hrs(k.estimate_h)} · ${statusOf(k.status).label}${p ? '\nPending push to Jira' : ''}`).join('\n\n')
                          + (canWrite ? '\nDrag to change dates or assignee' : '');
                        return (
                          <Fragment key={bl.key}>
                            <div role="button" tabIndex={0}
                              draggable={canWrite && !push.isPending}
                              onKeyDown={(e) => {
                                if (e.key !== 'Enter' && e.key !== ' ') return;
                                e.preventDefault();
                                if (!e.repeat) e.currentTarget.click();
                              }}
                              className="pg-block"
                              data-pending={pend || undefined}
                              title={tip}
                              aria-label={`${cl.items.map((x) => x.b.card.key).join(', ')} ${taskTitle(c)}`}
                              onClick={(e) => {
                                if (c.function_id) {
                                  panelTrigger.current = e.currentTarget;
                                  setFn(c.key);
                                } else open(c.key);
                              }}
                              onDragStart={(ev) => {
                                const g = ev.currentTarget.parentElement?.getBoundingClientRect();
                                if (!g) return;
                                drag.current = { grab: Math.floor(((ev.clientX - g.left) / g.width) * C) - bl.col, start: cl.start,
                                  items: cl.items.map((x) => ({ key: x.b.card.key, start: x.start, from: { start: x.b.card.planned_start!, member_id: x.b.card.worker_id } })) }; // from: where Jira has it
                                ev.dataTransfer.setData('text/plain', c.key);
                                ev.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => { drag.current = null; setDropRow(null); }}
                              style={{
                                left: `calc(${pc(bl.col)} + 2px)`, top, width: `calc(${pc(bl.span)} - 4px)`,
                                background: stripes(cl.items.map((x) => ganttColor(x.b.color_step))),
                                opacity: fnQ.data && !cl.items.some((x) => fnKeys.has(x.b.card.key)) ? 0.3 : 1,
                              }}
                            >
                              {cl.items.every((x) => x.b.card.status === 'C') && <Icon name="check" size={12} />}
                              {c.function_id ? c.function_name || c.function_id : c.summary}
                            </div>
                            {act && (
                              <div style={{ position: 'absolute', left: `calc(${pc(act.col)} + 2px)`, top: top + 23, width: `calc(${pc(act.span)} - 4px)`, height: 3, borderRadius: 2,
                                background: actLate ? 'var(--hl-red-fg)' : 'var(--text-heading)', pointerEvents: 'none' }} />
                            )}
                          </Fragment>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {fn && !ticketKey && <FunctionPanel q={fnQ} subtask={fn} today={today} planOf={planOf} close={() => setFn(null)} openTicket={open} />}

      {v && <section className="card" aria-label="Capacity by week" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="title">Capacity by week</div>
            <div className="eyebrow">Planned effort ÷ available hours after leave and holidays · includes pending changes</div>
          </div>
          <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--text-muted)' }}>
            {([['Healthy', 'var(--hl-ok)'], ['Near full', 'var(--hl-amber)'], ['Over capacity', 'var(--hl-red)']] as const).map(([l, bg]) => (
              <span key={l} style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span className="swatch" style={{ background: bg }} />{l}</span>
            ))}
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="pg-capacity muted">
              <span />
              {(capacity[0]?.weeks ?? []).map((w) => <span key={w.week_start} style={{ padding: '0 4px', fontWeight: 600 }}>{dm(w.week_start)} – {dm(add(w.week_start, 6))}</span>)}
            </div>
            {capacity.map((row) => {
              const m = av(members[row.member_id], row.member_id);
              return (
                <div key={row.member_id} className="pg-capacity">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Avatar a={m} size={22} /><span style={{ fontWeight: 600, color: 'var(--text-heading)' }}>{m.name}</span></div>
                  {row.weeks.map((w) => {
                    const over = w.level === 'over';
                    const bg = { over: 'var(--hl-red)', near: 'var(--hl-amber)', ok: 'var(--hl-ok)', idle: 'var(--surface-hover)' }[w.level] ?? 'var(--surface-hover)';
                    const sub = `${f2(w.planned_h)} / ${f2(w.available_h)}h`;
                    if (w.level === 'no_allocation') {
                      return (
                        <div key={w.week_start} title={`${f2(w.planned_h)}h planned, no allocation`} className="pg-load" style={{ background: hatch('var(--border-subtle)') + ',var(--surface-hover)' }}>
                          <span style={{ font: '600 12px/1 var(--font-text)', color: 'var(--text-muted)' }}>No allocation</span>
                        </div>
                      );
                    }
                    return (
                      <div key={w.week_start} title={sub} className="pg-load" style={{ background: bg }}>
                        <span style={{ font: `${over ? 700 : 600} 14px/1 var(--font-display)`, color: over ? 'var(--hl-red-fg)' : 'var(--text-heading)' }}>{w.pct == null ? '–' : w.pct + '%'}</span>
                        <span style={{ fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{sub}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </section>}
      {moves.length > 0 && (
        <section className="card pg-pending" aria-label="Changes pending push to Jira">
          {review && (
            <div className="pg-review" id={reviewId}>
              {preview.isError && <div style={{ padding: '0 16px 12px' }}><QueryError error={preview.error} /></div>}
              {unavailable.map(({ key, reason }) => (
                <div key={key} className="pg-unavailable">
                  <Icon name="triangle-alert" size={16} color="var(--hl-amber-fg)" />
                  <span className="key">{key}</span><span>{reason}</span>
                  <IconButton icon="undo-2" label={`Revert ${key}`} size="sm" onClick={() => revert(key)} />
                </div>
              ))}
              {changes.map((c) => {
                const card = allBlocks.find((x) => x.b.card.key === c.key)?.b;
                const diffs = [
                  c.from_start !== c.to_start && ['Planned Start', dm(c.from_start), dm(c.to_start)],
                  c.from_end !== c.to_end && ['Planned End', dm(c.from_end), dm(c.to_end)],
                  c.from_member !== c.to_member && ['Assignee', name(c.from_member), name(c.to_member)],
                ].filter(Boolean) as [string, string, string][];
                return (
                  <div key={c.key} className="pg-change">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 3, background: ganttColor(card?.color_step), flex: 'none' }} />
                      <span style={{ font: '600 11px/1 var(--font-mono)', color: 'var(--text-link)', flex: 'none' }}>{c.key}</span>
                      <span className="ellipsis heading" style={{ minWidth: 0 }}>{card?.card.summary}</span>
                    </div>
                    <div className="pg-diffs">
                      {diffs.map(([f, a, b]) => (
                        <span key={f} className="pg-diff">
                          <span className="muted">{f}</span><span className="muted" style={{ textDecoration: 'line-through' }}>{a}</span><Icon name="arrow-right" size={12} /><b className="heading">{b}</b>
                        </span>
                      ))}
                      {c.day_off.length > 0 && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--hl-amber-fg)' }}>Lands on a day off: {c.day_off.map(({ date, reason }) => `${dm(date)} ${reason}`).join(', ')}</span>}
                    </div>
                    <IconButton icon="undo-2" label={`Revert ${c.key}`} disabled={push.isPending} size="sm" onClick={() => revert(c.key)} />
                  </div>
                );
              })}
              {!preview.data && preview.isPending && <Loading />}
            </div>
          )}
          <div className="pg-actions">
            <div role="status" className="pg-summary">
              <b>{moves.length} {moves.length === 1 ? 'change' : 'changes'} not in Jira</b>
              {warnings > 0 && <span className="pg-warning"><Icon name="triangle-alert" size={16} />{warnings} day-off warning{warnings === 1 ? '' : 's'}</span>}
              {unavailable.length > 0 && <span className="pg-error"><Icon name="circle-alert" size={16} />{unavailable.length} unavailable</span>}
              {preview.isError && <span className="pg-error"><Icon name="circle-alert" size={16} />Preview failed</span>}
            </div>
            <span className="spacer" />
            <Button appearance="secondary" size="sm" aria-expanded={review} aria-controls={review ? reviewId : undefined}
              iconAfter={review ? 'chevron-down' : 'chevron-up'} onClick={() => setReview(!review)}>Review</Button>
            <Button appearance="subtle" size="sm" disabled={push.isPending} onClick={clear}>Discard all</Button>
            <Button size="sm" iconBefore="upload" disabled={!canWrite || !ready || push.isPending} title={off} onClick={pushAll}>Push to Jira</Button>
          </div>
        </section>
      )}
    </>
  );
}
