import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMe } from '../../../shared/api/queries';
import { Tabs } from '../../../shared/ds';
import { Loading, QueryError } from '../../../shared/ui/states';
import { testingConfigQuery } from '../api';
import { ReportGroupsCard } from './config/ReportGroupsCard';
import { DevicesCard } from './config/DevicesCard';
import { LabelsCard } from './config/LabelsCard';
import { ScopesCard } from './config/ScopesCard';
import { StatusesCard } from './config/StatusesCard';
import { TestingHead } from './TestingTabs';

const route = getRouteApi('/app/testing/config');

type Name = 'result_status' | 'scope_groups' | 'device_groups' | 'sheet_labels' | 'groups';
const TABS: { value: Name; label: string }[] = [
  { value: 'result_status', label: 'Result statuses' }, { value: 'scope_groups', label: 'Scope groups' },
  { value: 'device_groups', label: 'Device families' }, { value: 'sheet_labels', label: 'Sheet labels' },
];

/** How test case files are read: one config for every anken, which only an admin changes. */
export function ConfigPage() {
  const admin = !!useMe().data?.admin;
  const { tab: requested } = route.useSearch();
  const tab = requested === 'groups' && !admin ? 'result_status' : requested ?? 'result_status';
  const tabs: typeof TABS = admin ? [...TABS, { value: 'groups', label: 'Report groups' }] : TABS;
  const navigate = route.useNavigate();
  const q = useQuery(testingConfigQuery);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/config" title="Config" />
      <Tabs tabs={tabs} value={tab} onChange={(t) => void navigate({ search: (s) => ({ ...s, tab: t === 'result_status' ? undefined : t }) })} />
      {admin && <div hidden={tab !== 'groups'}><ReportGroupsCard /></div>}
      {q.isPending ? <Loading /> : q.isError ? <QueryError error={q.error} /> : <>
        <div hidden={tab !== 'result_status'}><StatusesCard json={q.data.result_status} editable={admin} /></div>
        <div hidden={tab !== 'scope_groups'}><ScopesCard json={q.data.scope_groups} editable={admin} /></div>
        <div hidden={tab !== 'device_groups'}><DevicesCard json={q.data.device_groups} editable={admin} /></div>
        <div hidden={tab !== 'sheet_labels'}><LabelsCard json={q.data.sheet_labels} editable={admin} /></div>
      </>}
    </div>
  );
}
