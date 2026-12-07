import { useIsMutating } from '@tanstack/react-query';
import { errorMessage } from '../../../shared/api/errors';
import { useMeta } from '../../../shared/api/queries';
import { Icon } from '../../../shared/ds';
import { relTime } from '../../../shared/format/dates';
import { useToast } from '../../../shared/state/toast';
import { SYNC_KEY, useSyncNow } from '../api';
import { useTick } from './useTick';

/** The top bar's button beside the anken switcher: runs an incremental Jira sync and says when the last one ran. */
export function SyncButton() {
  const meta = useMeta().data;
  const toast = useToast();
  const sync = useSyncNow({
    done: (r) => { if (r.status === 'failed') toast(r.error ?? 'Sync failed', true); else toast('Synced with Jira'); },
    failed: (e) => toast(errorMessage(e), true),
  });
  // keyed on the mutation, so a sync started by an earlier mount of the button still shows as running
  const running = useIsMutating({ mutationKey: SYNC_KEY }) > 0;
  useTick(30_000);
  const s = meta?.sync;
  const failed = s?.status === 'failed';
  const unset = !!meta && meta.mode !== 'demo' && !meta.projects.length;
  const sub = running ? 'Syncing…'
    : unset ? 'Jira not set up yet'
    : failed ? `Failed · ${relTime(s?.finished_at ?? null)}`
    : s?.last_ok_at ? `Synced ${relTime(s.last_ok_at)}` : 'Not synced yet';
  const run = () => sync.mutate(false);

  return (
    <button type="button" className={`tt-sync${failed ? ' failed' : ''}${running ? ' running' : ''}`} onClick={run} disabled={running || unset}
      aria-label="Sync Jira" title={failed && s?.error ? `Sync Jira · last sync failed: ${s.error}` : `Sync Jira · ${sub}`}>
      <Icon name={failed && !running ? 'triangle-alert' : 'refresh-cw'} size={14} />
      <span className="tt-sync-label">Sync Jira</span>
      <span className="tt-sync-sub">{sub}</span>
    </button>
  );
}
