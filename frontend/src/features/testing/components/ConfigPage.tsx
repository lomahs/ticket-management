import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMe } from '../../../shared/api/queries';
import { Tabs } from '../../../shared/ds';
import { Loading, QueryError } from '../../../shared/ui/states';
import { testingConfigQuery } from '../api';
import { DevicesCard } from './config/DevicesCard';
import { LabelsCard } from './config/LabelsCard';
import { ScopesCard } from './config/ScopesCard';
import { StatusesCard } from './config/StatusesCard';
import { TestingHead } from './TestingTabs';

const route = getRouteApi('/app/testing/config');

type Name = 'result_status' | 'scope_groups' | 'device_groups' | 'sheet_labels';
const TABS: { value: Name; label: string }[] = [
  { value: 'result_status', label: 'Result statuses' }, { value: 'scope_groups', label: 'Scope groups' },
  { value: 'device_groups', label: 'Device families' }, { value: 'sheet_labels', label: 'Sheet labels' },
];

/** How test case files are read: one config for every anken, which only an admin changes. */
export function ConfigPage() {
  const admin = !!useMe().data?.admin;
  const tab = route.useSearch().tab ?? 'result_status';
  const navigate = route.useNavigate();
  const q = useQuery(testingConfigQuery);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/config" title="Config" />
      <Tabs tabs={TABS} value={tab} onChange={(t) => void navigate({ search: (s) => ({ ...s, tab: t === 'result_status' ? undefined : t }) })} />
      {q.isPending ? <Loading /> : q.isError ? <QueryError error={q.error} /> : <>
        <div hidden={tab !== 'result_status'}><StatusesCard json={q.data.result_status} editable={admin} /></div>
        <div hidden={tab !== 'scope_groups'}><ScopesCard json={q.data.scope_groups} editable={admin} /></div>
        <div hidden={tab !== 'device_groups'}><DevicesCard json={q.data.device_groups} editable={admin} /></div>
        <div hidden={tab !== 'sheet_labels'}><LabelsCard json={q.data.sheet_labels} editable={admin} /></div>
      </>}
    </div>
  );
}
