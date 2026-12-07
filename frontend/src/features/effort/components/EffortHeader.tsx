import { PageHead, SubTabs } from '../../../shared/ui/bits';

export function EffortHeader({ tab }: { tab: 'timesheet' | 'analysis' | 'burndown' }) {
  return (
    <PageHead named title="Effort" tabs={
      <SubTabs label="Effort" items={[
        { to: '/effort/timesheet', label: 'Timesheet', on: tab === 'timesheet' },
        { to: '/effort/analysis', label: 'Analysis', on: tab === 'analysis' },
        { to: '/effort/burndown', label: 'Burndown', on: tab === 'burndown' },
      ]} />
    } />
  );
}
