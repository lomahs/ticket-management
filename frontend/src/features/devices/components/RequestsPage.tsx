import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../../shared/api/errors';
import { can, membersQuery, useMe } from '../../../shared/api/queries';
import { Button } from '../../../shared/ds';
import { useToast } from '../../../shared/state/toast';
import { PageHead, Section } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { borrowingsQuery, catalogQuery, devicesQuery, useBorrowingAction, type BorrowingAction, type BorrowingRow } from '../api';
import { BorrowingTable } from './BorrowingTable';
import { dateTime } from './labels';
import { RequestDialog } from './RequestDialog';

const OPEN = ['pending', 'accepted', 'handed_over'];

/** The borrowings still open: waiting for a decision, accepted and not handed over yet, and borrowed now. */
export function RequestsPage() {
  const me = useMe().data;
  const write = can(me, 'devices', 'write');
  const list = useQuery(borrowingsQuery(OPEN));
  const catalog = useQuery(catalogQuery).data;
  const devices = useQuery(devicesQuery).data ?? [];
  const members = useQuery(membersQuery(null)).data ?? [];
  const act = useBorrowingAction();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  if (list.isPending) return <Loading />;
  if (list.isError) return <QueryError error={list.error} />;
  // as the server decides it: the request was made by this user's member, or by their e-mail when they have no member
  const mine = (r: BorrowingRow) => !!me && r.borrowing.requested_by === (me.member_id ?? me.email);
  const of = (status: string) => list.data.filter((r) => r.borrowing.status === status);
  const busy = act.isPending;
  const who = (id: string) => members.find((m) => m.id === id)?.name ?? id;
  // the row's device and borrower in the name, so each button says what it acts on
  const named = (r: BorrowingRow, label: string) => {
    const w = who(r.borrowing.borrower_id);
    if (label === 'Return') return `Return ${r.asset_code} from ${w}`;
    if (label === 'Hand over') return `Hand over ${r.asset_code} to ${w}`;
    return `${label} ${r.asset_code} for ${w}`;
  };
  const btn = (r: BorrowingRow, action: BorrowingAction, label: string, primary = false) => (
    <Button key={action} size="sm" appearance={primary ? 'primary' : 'subtle'} disabled={busy} aria-label={named(r, label)}
      onClick={() => act.mutate({ id: r.borrowing.id, action }, { onError: (e) => toast(errorMessage(e), true) })}>{label}</Button>
  );
  const cancel = (r: BorrowingRow) => (write || mine(r)) && btn(r, 'cancel', 'Cancel request');
  const table = (label: string, rows: BorrowingRow[], empty: string, actions: (r: BorrowingRow) => ReactNode, when?: Parameters<typeof BorrowingTable>[0]['when']) => (
    <BorrowingTable label={label} rows={rows} catalog={catalog} members={members} empty={empty} actions={actions} when={when} />
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <PageHead title="Requests" named>
        <Button iconBefore="plus" onClick={() => setAsking(true)} disabled={!catalog || !devices.length}>New request</Button>
      </PageHead>
      <Section title="Waiting" sub="Requests waiting for a decision" pad={false}>
        {table('Waiting', of('pending'), 'No request is waiting.', (r) => <>{write && btn(r, 'accept', 'Accept', true)}{write && btn(r, 'reject', 'Reject')}{cancel(r)}</>,
          ['Asked', (r) => <span className="mono">{dateTime(r.borrowing.requested_at)}</span>])}
      </Section>
      <Section title="Accepted" sub="Accepted, not handed over yet" pad={false}>
        {table('Accepted', of('accepted'), 'No accepted request.', (r) => <>{write && btn(r, 'hand-over', 'Hand over', true)}{cancel(r)}</>)}
      </Section>
      <Section title="Borrowed" sub="Handed over, not returned yet" pad={false}>
        {table('Borrowed', of('handed_over'), 'No device is borrowed.', (r) => <>{write && btn(r, 'return', 'Return', true)}</>,
          ['Handed over', (r) => <span className="mono">{dateTime(r.borrowing.handed_over_at)}</span>])}
      </Section>
      {asking && catalog && (
        <RequestDialog devices={devices} catalog={catalog} members={members} write={write} close={() => setAsking(false)} />
      )}
    </div>
  );
}
