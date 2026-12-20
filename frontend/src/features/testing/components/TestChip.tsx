import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useCan } from '../../../shared/api/queries';
import { Icon } from '../../../shared/ds';
import { functionsQuery } from '../api';

/**
 * A function's test progress on the Function matrix, when a test case file is linked to it: worked of In Scope cases and the
 * open issues by status (NG, Pending; a Cancel is not one); it opens the file's Summary. The Detail plan names the Task by its summary or its name, so both are matched.
 */
export function TestChip({ task, fn }: { task: { key: string; name?: string | null; summary: string }; fn: string }) {
  const epic = useParams({ strict: false, select: (p) => (p as { epic?: string }).epic });
  const can = useCan('testing');
  const q = useQuery({ ...functionsQuery(epic ?? ''), enabled: can && !!epic, staleTime: 60_000 });
  const matches = q.data?.filter((x) => x.file_id != null && x.counts && x.function === fn && (x.task === task.summary || (!!task.name && x.task === task.name)));
  // A title can be shared by multiple Tasks. Never borrow another Task's chip.
  const o = matches?.find((x) => x.task_key === task.key)
    ?? (matches?.length === 1 && !matches[0].task_key ? matches[0] : undefined);
  if (!o?.counts || o.file_id == null) return null;
  const { worked, total, issues } = o.counts;
  const open = Object.entries(issues).filter(([, n]) => n > 0);
  const title = `Test cases worked of In Scope cases, from the linked test case file${open.length
    ? `; open issues by result: ${open.map(([k, n]) => `${n} ${k}`).join(', ')} (a Cancel is not an issue)` : ''}`;
  return (
    <Link to="/testing" search={{ anken: epic, file: o.file_id }} className="tc-chip hv-bg" title={title}
      style={{ background: 'var(--surface-hover)', color: 'var(--text-heading)', textDecoration: 'none' }}>
      <Icon name="flask-conical" size={12} />
      {`Test ${worked}/${total}${open.map(([k, n]) => ` · ${n} ${k}`).join('')}`}
    </Link>
  );
}
