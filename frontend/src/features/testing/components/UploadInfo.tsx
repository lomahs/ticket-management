import type { Schemas } from '../../../shared/api/types';
import { Button } from '../../../shared/ds';
import { dateTime, relTime } from '../../../shared/format/dates';
import { fileName } from '../model/file';

export function UploadedAt({ at }: { at: string }) {
  return <time dateTime={at} title={dateTime(at)}>{relTime(at)}</time>;
}

export function Freshness({ files, ids, group }: { files: Schemas['FileInfo'][]; ids: Set<number>; group?: number }) {
  const uploads = files.filter((f) => ids.has(f.id) && Number.isFinite(Date.parse(f.uploaded_at)))
    .sort((a, b) => Date.parse(a.uploaded_at) - Date.parse(b.uploaded_at));
  const latest = uploads.at(-1);
  const oldest = uploads[0];
  if (!latest) return null;
  return (
    <span className="eyebrow" style={{ overflowWrap: 'anywhere' }}>
      Latest upload <UploadedAt at={latest.uploaded_at} />
      {Date.parse(oldest.uploaded_at) !== Date.parse(latest.uploaded_at) && <>
        {' · Oldest '}<UploadedAt at={oldest.uploaded_at} /> · {group && oldest.epic + ' · '}
        <span title={oldest.name}>{fileName(oldest.name)}</span>
      </>}
    </span>
  );
}

export function UnavailableFile({ clear }: { clear: () => void }) {
  return (
    <section className="card tc-bar" aria-label="File unavailable">
      This file is unavailable for the selected phases. <Button appearance="subtle" size="sm" onClick={clear}>Show every file</Button>
    </section>
  );
}
