import { TestingHead, WithAnken } from './TestingTabs';

export function ConfigPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', minWidth: 0 }}>
      <TestingHead at="/testing/config" title="Config" />
      <WithAnken>{() => null}</WithAnken>
    </div>
  );
}
