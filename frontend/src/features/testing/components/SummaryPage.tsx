import { TestingHead, WithAnken } from './TestingTabs';

export function SummaryPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing" title="Summary" />
      <WithAnken>{() => null}</WithAnken>
    </div>
  );
}
