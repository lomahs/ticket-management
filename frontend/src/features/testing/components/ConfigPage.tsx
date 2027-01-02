import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMe, useVisibleAnken } from '../../../shared/api/queries';
import { Icon, Tabs } from '../../../shared/ds';
import { affectedAnken, memberLabel } from '../../../shared/format/labels';
import { useAnkenScope } from '../../../shared/state/anken';
import { Loading, QueryError } from '../../../shared/ui/states';
import { testingConfigQuery } from '../api';
import { ConfigContext } from './config/ConfigContext';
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

export function ConfigPage() {
  const admin = !!useMe().data?.admin;
  const tab = route.useSearch().tab ?? 'result_status';
  const navigate = route.useNavigate();
  const { anken } = useAnkenScope();
  const target = useVisibleAnken().find((a) => a.key === anken);
  const q = useQuery(testingConfigQuery(anken));
  const group = q.data?.group;
  const affected = group ? affectedAnken(group.members, group.off) : anken ?? '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/config" title="Config" />
      {anken ? <b className="heading">Settings of {target ? memberLabel({ ...target, prefix: target.anken_prefix ?? null }) : anken}</b>
        : <div><b className="heading">Shared settings</b> <span className="muted">An anken uses these until it has its own setting.</span></div>}
      {admin && group && (
        <div className="pm-note warn">
          <b><Icon name="triangle-alert" size={16} />{group.conflict ?? `${anken} is in the report group ${group.name}. Saving changes the setting for every anken in it: ${affected}.`}</b>
        </div>
      )}
      <Tabs tabs={TABS} value={tab} onChange={(t) => void navigate({ search: (s) => ({ ...s, tab: t === 'result_status' ? undefined : t }) })} />
      {q.isPending ? <Loading /> : q.isLoadingError ? <QueryError error={q.error} /> : (
        <ConfigContext.Provider key={anken ?? 'shared'} value={{ anken, affected, own: q.data.own, conflict: !!group?.conflict }}>
          <div hidden={tab !== 'result_status'}><StatusesCard json={q.data.settings.result_status} editable={admin} /></div>
          <div hidden={tab !== 'scope_groups'}><ScopesCard json={q.data.settings.scope_groups} editable={admin} /></div>
          <div hidden={tab !== 'device_groups'}><DevicesCard json={q.data.settings.device_groups} editable={admin} /></div>
          <div hidden={tab !== 'sheet_labels'}><LabelsCard json={q.data.settings.sheet_labels} editable={admin} /></div>
        </ConfigContext.Provider>
      )}
    </div>
  );
}
