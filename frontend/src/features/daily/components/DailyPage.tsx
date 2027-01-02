import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';
import { useCan, useScopedMemberMap } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Select } from '../../../shared/ds';
import { D, dm, f2, WDN } from '../../../shared/format/dates';
import { diffText, memberLabel, onPlan } from '../../../shared/format/labels';
import { useAnkenScope } from '../../../shared/state/anken';
import { useToast } from '../../../shared/state/toast';
import { BeforeCancelMark, BurndownChart, CancelledChip } from '../../../shared/ui/BurndownChart';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { PickAnken } from '../../../shared/ui/PickAnken';
import { Loading, QueryError } from '../../../shared/ui/states';
import { dailyGroupQuery, dailyGroupsQuery, dailyQuery, useCapture } from '../api';
import { DailyScope } from './DailyScope';
import { FunctionOverview } from './FunctionOverview';
import { Issues } from './Issues';
import { C } from './metro';
import { Process } from './Process';

const route = getRouteApi('/app/daily');
const ALL = '';
const NO_PHASE = 'No phase to show. Pick the phases in Structure under Settings.';

/** "Mon 06/10". */
const day = (d: string) => `${WDN[D(d).getUTCDay()]} ${dm(d)}`;
/** "18:00" of an ISO local date-time. */
const hm = (at: string) => at.slice(11, 16);

export function DailyPage() {
  const { anken } = useAnkenScope();
  const { group, epic, date } = route.useSearch();
  const navigate = route.useNavigate();
  const list = useQuery(dailyGroupsQuery);
  const groups = list.data ?? [];
  const selected = groups.find((g) => g.id === group);
  const unavailableEpic = epic && !selected?.members.some((m) => m.key === epic);
  const placeholder = list.isPending ? 'Loading…' : list.isError ? 'Report group' : 'Group unavailable';
  const selectors = (groups.length > 0 || group != null) && (
    <>
      <Select size="sm" aria-label="Report group" style={{ width: 200 }} value={String(group ?? '')}
        options={[{ value: '', label: 'Use anken switcher' },
          ...(group && !selected ? [{ value: String(group), label: placeholder, disabled: true }] : []),
          ...groups.map((g) => ({ value: String(g.id), label: g.name }))]}
        onChange={(v) => navigate({ search: (s) => ({ ...s, group: v ? Number(v) : undefined, epic: undefined, date: undefined, phase: undefined }) })} />
      {selected && <Select size="sm" aria-label="Filter by anken" style={{ width: 200 }} value={epic ?? ''}
        options={[{ value: '', label: 'All anken in group' },
          ...(epic && unavailableEpic ? [{ value: epic, label: 'Anken unavailable', disabled: true }] : []),
          ...selected.members.map((m) => ({ value: m.key, label: memberLabel(m) }))]}
        onChange={(v) => navigate({ search: (s) => ({ ...s, epic: v || undefined, date: undefined }) })} />}
    </>
  );
  const single = group ? selected && !unavailableEpic ? epic : undefined : anken;
  const combined = selected && !epic;
  const one = useQuery({ ...dailyQuery(single ?? '', date), enabled: !!single });
  const all = useQuery({ ...dailyGroupQuery(group ?? 0), enabled: !!combined });
  const target = group ? single ? `group:${group}:epic:${single}` : `group:${group}` : `anken:${single}`;
  const pickDay = (d: string) => navigate({ search: (s) => ({ ...s, date: d || undefined }) });
  let controls: ReactNode = null;
  let report: ReactNode;
  if (single) {
    if (one.isPending) {
      report = <Loading />;
    } else if (one.isError) {
      controls = date && <Button size="sm" onClick={() => pickDay(ALL)}>Show today</Button>;
      report = <QueryError error={one.error} />;
    } else {
      controls = <Toolbar key={target} v={one.data} anken={single} pending={one.isPlaceholderData} pick={pickDay} />;
      report = <DailyOf key={target} v={one.data} anken={single} />;
    }
  } else if (combined) {
    if (all.isPending) {
      report = <Loading />;
    } else if (all.isError) {
      report = all.error instanceof ApiError && all.error.status === 404 ? <Unavailable /> : <QueryError error={all.error} />;
    } else {
      const c = all.data;
      controls = <><span>Today · {day(c.today)}</span><span className="do-pill do-status live">Live</span></>;
      report = <DailyBody key={target} c={c} groups={c.groups} date={c.today} live anken={null} owners={c.members}
        none={c.groups.length ? null : NO_PHASE} />;
    }
  } else if (group) {
    report = list.isPending ? <Loading /> : list.isError ? <QueryError error={list.error} /> : <Unavailable />;
  } else {
    report = <PickAnken />;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, width: '100%', minWidth: 0 }}>
      <h1 className="sr-only">Daily overview</h1>
      {(selectors || controls) && <div className="do-bar">{selectors}{controls}</div>}
      {report}
    </div>
  );
}

function Unavailable() {
  return <div className="card empty-row">This report group or anken is unavailable.</div>;
}

function DailyOf({ anken, v }: { anken: string; v: Schemas['DailyView'] }) {
  const c = v.content;
  const daily = v.daily_phases;
  const groups = daily.length ? c.groups.filter((g) => daily.includes(g.name)) : c.groups;
  const none = groups.length ? null
    : !daily.length ? 'No phase has started yet.'
      : v.live ? NO_PHASE : 'None of the Daily phases had started on this day.';
  return <DailyBody c={c} groups={groups} date={c.date} live={v.live} anken={anken} none={none} />;
}

function DailyBody({ c, groups, date, live, anken, owners, none }: {
  c: Schemas['DailyContent'] | Schemas['DailyGroupView']; groups: Schemas['DailyGroup'][]; date: string;
  live: boolean; anken: string | null; owners?: Schemas['ReportGroupMember'][]; none: string | null;
}) {
  const { phase } = route.useSearch();
  const navigate = route.useNavigate();
  const people = useScopedMemberMap(anken);
  const picked = phase != null && groups.some((g) => g.name === phase) ? phase : undefined;
  const chart = c.burndowns.find((b) => (b.phase ?? undefined) === picked);
  // Older snapshots only captured progress for the whole anken.
  const progress = chart?.progress ?? (picked == null ? c : null);
  return (
    <DailyScope.Provider value={{ people, owners: owners && new Map(owners.map((m) => [m.key, m])), today: date }}>
      <Process groups={groups} burndowns={c.burndowns} pct={c.pct} phase={picked} pick={(p) => navigate({ search: (s) => ({ ...s, phase: p }) })} />
      <section className="card" aria-label="Effort burndown" style={{ padding: 16, minWidth: 0 }}>
        <div className="do-bar" style={{ marginBottom: 16 }}>
          <h2 className="do-title">Effort burndown · <span>{picked ?? 'All phases'}</span></h2>
          {progress ? (
            <>
              <b className="mono heading">{progress.pct}%</b>
              <b className="mono" style={{ color: onPlan(progress.diff_h) || progress.diff_h < 0 ? C.done : C.late }}>
                {diffText(progress.diff_h)}
              </b>
            </>
          ) : chart && <span className="muted">Not captured for this phase</span>}
          {chart?.chart.cancelled && <CancelledChip c={chart.chart.cancelled} />}
          {chart && (
            <div className="legend do-series">
              {chart.chart.cancelled && <span><BeforeCancelMark />Before cancel</span>}
              <span><span className="do-plan" />Plan {progress && <b>{f2(progress.plan_remain_h)}h</b>}</span>
              <span><span className="do-actual" />Actual {progress && <b>{f2(progress.actual_remain_h)}h</b>}</span>
            </div>
          )}
        </div>
        {chart ? (
          <BurndownChart b={chart.chart} today={date} todayLabel={live ? 'Today' : day(date)} height={260}
            empty="No sub-tasks with planned dates and an estimate." />
        ) : (
          <div style={{ padding: '40px 0', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
            No sub-tasks with a plan and an estimate yet.
          </div>
        )}
      </section>
      <FunctionOverview groups={groups} phase={picked} none={none} today={date} />
      <Issues typed={c.typed} anken={anken} editable={live} />
    </DailyScope.Provider>
  );
}

/** The day shown (today live, or a captured day), when it was captured, and the Capture button for today. */
function Toolbar({ v, anken, pending, pick }: {
  pending: boolean; v: Schemas['DailyView']; anken: string; pick: (date: string) => void;
}) {
  const members = useScopedMemberMap(anken);
  const canCapture = useCan('overview', 'write');
  const capture = useCapture(anken);
  const toast = useToast();
  const by = v.captured_by === 'auto' ? 'auto' : members[v.captured_by ?? '']?.name ?? v.captured_by;
  const captured = v.captured_at ? `${hm(v.captured_at)}${by ? ' · ' + by : ''}` : null;
  const status = v.live ? `Live · ${captured ? 'captured ' + captured : 'not captured yet'}` : captured ? `Captured ${captured}` : 'Captured';
  const auto = v.auto_capture === 'off' ? 'Auto capture off' : `Auto capture daily at ${v.auto_capture}`;
  const options = [
    { value: ALL, label: `Today · ${day(v.today)}` },
    ...v.snapshots.filter((s) => s.date !== v.today).map((s) => ({ value: s.date, label: day(s.date) })),
  ];
  return (
    <>
      <Select size="sm" aria-label="Day" style={{ width: 184 }} value={v.live ? ALL : v.content.date} options={options} onChange={pick} />
      <InfoButton label={status} visibleLabel={status} className={`do-pill do-status${v.live ? ' live' : ''}`} tipClassName="do-tip">
        {auto}
      </InfoButton>
      <span className="spacer" />
      {v.live && canCapture && (
        <Button appearance="secondary" size="sm" iconBefore="camera" title={auto} disabled={pending || capture.isPending}
          onClick={() => capture.mutate(undefined, {
            onSuccess: () => toast(`Captured the Daily Overview of ${day(v.today)}`),
            onError: (e) => toast(errorMessage(e), true),
          })}>
          Capture
        </Button>
      )}
    </>
  );
}
