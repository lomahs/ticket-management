import { useQuery } from '@tanstack/react-query';
import { membersQuery } from '../../../shared/api/queries';
import { PageHead } from '../../../shared/ui/bits';
import { Loading, QueryError } from '../../../shared/ui/states';
import { borrowingsQuery, catalogQuery } from '../api';
import { BorrowingTable } from './BorrowingTable';
import { dateTime, STATUS_LABEL } from './labels';

const CLOSED = ['returned', 'rejected', 'cancelled'];

/** The borrowings that are over: returned, rejected or cancelled, newest first, the hidden devices' included. */
export function HistoryPage() {
  const list = useQuery(borrowingsQuery(CLOSED));
  const catalog = useQuery(catalogQuery).data;
  const members = useQuery(membersQuery(null)).data ?? [];
  if (list.isPending) return <Loading />;
  if (list.isError) return <QueryError error={list.error} />;
  const rows = list.data.filter((r) => CLOSED.includes(r.borrowing.status));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead title="History" named />
      <div className="card card-clip">
        <BorrowingTable label="History" rows={rows} catalog={catalog} members={members} empty="No borrowing is over yet."
          when={['Outcome', (r) => (
            <>
              <div>{STATUS_LABEL[r.borrowing.status]}</div>
              <div className="eyebrow mono">{dateTime(r.borrowing.returned_at ?? r.borrowing.decided_at ?? '')}</div>
            </>
          )]} />
      </div>
    </div>
  );
}
