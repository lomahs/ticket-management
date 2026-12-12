import { TestingHead, WithAnken } from './TestingTabs';

export function BurndownPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/burndown" title="Burndown" />
      <WithAnken>{() => null}</WithAnken>
    </div>
  );
}
