import { TestingHead, WithAnken } from './TestingTabs';

export function DailyPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/daily" title="Daily" />
      <WithAnken>{() => null}</WithAnken>
    </div>
  );
}
