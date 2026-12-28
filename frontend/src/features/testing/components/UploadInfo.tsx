import type { Schemas } from '../../../shared/api/types';
import { InfoButton } from '../../../shared/ui/InfoButton';
import { Button, Icon } from '../../../shared/ds';
import { dateTime, relTime } from '../../../shared/format/dates';
import { fileName } from '../model/file';

export function UploadedAt({ at }: { at: string }) {
  return <time dateTime={at} title={dateTime(at)}>{relTime(at)}</time>;
}

export function Freshness({ files, ids }: { files: Schemas['FileInfo'][]; ids: Set<number> }) {
  const uploads = files.filter((f) => ids.has(f.id) && Number.isFinite(Date.parse(f.uploaded_at)))
    .sort((a, b) => Date.parse(a.uploaded_at) - Date.parse(b.uploaded_at));
  const latest = uploads.at(-1);
  const oldest = uploads[0];
  if (!latest) return null;
  const line = (label: string, f: Schemas['FileInfo']) => (
    <span>{label} · {f.epic} · <span title={f.name}>{fileName(f.name)}</span> · <time dateTime={f.uploaded_at}>{dateTime(f.uploaded_at)}</time></span>
  );
  const age = relTime(latest.uploaded_at);
  return (
    <InfoButton label={`Latest upload ${age}`} align="end" className="tc-fresh" tipClassName="tc-fresh-tip"
      visibleLabel={<><Icon name="clock" size={14} /><time dateTime={latest.uploaded_at}>{age}</time></>}>
      {line('Latest', latest)}
      {Date.parse(oldest.uploaded_at) !== Date.parse(latest.uploaded_at) && line('Oldest', oldest)}
    </InfoButton>
  );
}

export function UnavailableFile({ clear }: { clear: () => void }) {
  return (
    <section className="card tc-bar" aria-label="File unavailable">
      This file is unavailable for the selected phases. <Button appearance="subtle" size="sm" onClick={clear}>Show every file</Button>
    </section>
  );
}
