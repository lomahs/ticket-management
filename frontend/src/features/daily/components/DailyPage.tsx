import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { errorMessage } from '../../../shared/api/errors';
import { useCan, useMemberMap } from '../../../shared/api/queries';
import type { Schemas } from '../../../shared/api/types';
import { Button, Select } from '../../../shared/ds';
import { D, dm, f2, WDN } from '../../../shared/format/dates';
import { signedH } from '../../../shared/format/labels';
import { useAnkenScope } from '../../../shared/state/anken';
import { useToast } from '../../../shared/state/toast';
import { BeforeCancelMark, BurndownChart, CancelledChip } from '../../../shared/ui/BurndownChart';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { PickAnken } from '../../../shared/ui/PickAnken';
import { Loading, QueryError } from '../../../shared/ui/states';
import { dailyQuery, useCapture } from '../api';
import { FunctionOverview } from './FunctionOverview';
import { Issues } from './Issues';
import { C } from './metro';
import { Process } from './Process';

const route = getRouteApi('/app/daily');
const ALL = '';

/** "Mon 06/10". */
const day = (d: string) => `${WDN[D(d).getUTCDay()]} ${dm(d)}`;
/** "18:00" of an ISO local date-time. */
const hm = (at: string) => at.slice(11, 16);

export function DailyPage() {
  const { anken } = useAnkenScope();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, width: '100%', minWidth: 0 }}>
      <h1 className="sr-only">Daily overview</h1>
      {anken ? <DailyOf key={anken} anken={anken} /> : <PickAnken />}
    </div>
  );
}

/**
 * One anken: today live, or a captured day (`date`). The phase picked in Process (`phase`, none: all phases) sets what the
 * header, the burndown and the Function overview show.
 */
function DailyOf({ anken }: { anken: string }) {
  const { date, phase } = route.useSearch();
  const navigate = route.useNavigate();
  const q = useQuery(dailyQuery(anken, date));
  if (q.isPending) return <Loading />;
  const pickDay = (d: string) => navigate({ search: (s) => ({ ...s, date: d || undefined }) });
  if (q.isError) return (
    <div className="do-bar">
      <QueryError error={q.error} />
      {date && <Button size="sm" onClick={() => pickDay(ALL)}>Show today</Button>}
    </div>
  );
  const v = q.data;
  const c = v.content;
  const daily = v.daily_phases;
  // the anken's Daily phases (Structure under Settings), else every phase group, in the server's order
  const groups = daily.length ? c.groups.filter((g) => daily.includes(g.name)) : c.groups;
  const none = groups.length ? null
    : !daily.length ? 'No phase has started yet.'
      : v.live ? 'No phase to show. Pick the phases in Structure under Settings.' : 'None of the Daily phases had started on this day.';
  const picked = phase != null && groups.some((g) => g.name === phase) ? phase : undefined;
  const chart = c.burndowns.find((b) => (b.phase ?? undefined) === picked);
  // Older snapshots only captured progress for the whole anken.
  const progress = chart?.progress ?? (picked == null ? c : null);
  return (
    <>
      <Toolbar v={v} anken={anken} pending={q.isPlaceholderData} pick={pickDay} />
      <Process groups={groups} burndowns={c.burndowns} pct={c.pct} phase={picked} pick={(p) => navigate({ search: (s) => ({ ...s, phase: p }) })} />
      <section className="card" aria-label="Effort burndown" style={{ padding: 16, minWidth: 0 }}>
        <div className="do-bar" style={{ marginBottom: 16 }}>
          <h2 className="do-title">Effort burndown · <span>{picked ?? 'All phases'}</span></h2>
          {progress ? (
            <>
              <b className="mono heading">{progress.pct}%</b>
              <b className="mono" style={{ color: progress.diff_h <= 0 ? C.done : C.late }}>
                {signedH(progress.diff_h)} {progress.diff_h <= 0 ? 'ahead' : 'delay'}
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
          <BurndownChart b={chart.chart} today={c.date} todayLabel={v.live ? 'Today' : day(c.date)} height={260}
            empty="No sub-tasks with planned dates and an estimate." />
        ) : (
          <div style={{ padding: '40px 0', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
            No sub-tasks with a plan and an estimate yet.
          </div>
        )}
      </section>
      <FunctionOverview groups={groups} phase={picked} none={none} today={c.date} />
      <Issues typed={c.typed} anken={anken} editable={v.live} />
    </>
  );
}

/** The day shown (today live, or a captured day), when it was captured, and the Capture button for today. */
function Toolbar({ v, anken, pending, pick }: { pending: boolean; v: Schemas['DailyView']; anken: string; pick: (date: string) => void }) {
  const members = useMemberMap();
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
    <div className="do-bar">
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
    </div>
  );
}
