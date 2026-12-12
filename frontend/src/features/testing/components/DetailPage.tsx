import { TestingHead, WithAnken } from './TestingTabs';

export function DetailPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/detail" title="Detail" />
      <WithAnken>{() => null}</WithAnken>
    </div>
  );
}
