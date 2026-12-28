import { useNavigate, useSearch } from '@tanstack/react-router';
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Schemas } from '../../../shared/api/types';
import { Button, DateRangeField, Icon, Select } from '../../../shared/ds';
import { dm, ymd } from '../../../shared/format/dates';
import { fileName } from '../model/file';
import { PhasePicker } from './TableBits';

export const ReportSelectors = createContext<ReactNode>(null);
type FileInfo = Schemas['FileInfo'];
export type AppliedFilter = { label: string; title?: string; name?: string; clear: () => void };

export function fileLabel(file: FileInfo, group?: number) {
  return (group ? file.epic + ' · ' : '') + fileName(file.name);
}

export function dateLabel(from?: string, to?: string) {
  if (!from) return to ? 'To ' + ymd(to) : '';
  if (!to) return 'From ' + ymd(from);
  const format = from.slice(0, 4) === to.slice(0, 4) ? dm : ymd;
  return format(from) + ' – ' + format(to);
}

/** One bar, including on loading/error paths where only the report selectors are available. */
export function ReportBar({ phases = [], onPhase, filters = [], clear, freshness, children }: {
  phases?: string[]; onPhase?: (value?: string) => void; filters?: AppliedFilter[];
  clear?: () => void; freshness?: ReactNode; children?: ReactNode;
}) {
  const selectors = useContext(ReportSelectors);
  const { phase } = useSearch({ strict: false });
  const navigate = useNavigate();
  const bar = useRef<HTMLDivElement>(null);
  const remove = (action: () => void) => {
    const trigger = bar.current?.querySelector<HTMLElement>('[aria-haspopup="dialog"]');
    (trigger ?? bar.current?.querySelector('select:enabled'))?.focus();
    action();
  };
  return (
    <div className="tc-report-bar" ref={bar} role="group" aria-label="Report">
      {selectors}
      <PhasePicker phases={phases} value={phase} onChange={onPhase ?? ((value) =>
        void navigate({ to: '.', search: (s) => ({ ...s, phase: value, file: undefined, sheet: undefined }) }))} />
      {children && <ReportFilters count={filters.length}>{children}</ReportFilters>}
      {filters.map((f) => (
        <button key={f.label} type="button" className="tc-applied" title={f.title ?? f.label}
          aria-label={f.name ?? 'Clear ' + f.label} onClick={() => remove(f.clear)}>
          <span className="ellipsis">{f.label}</span><Icon name="x" size={14} />
        </button>
      ))}
      {filters.length > 1 && clear && <Button size="sm" appearance="link" style={{ height: 32 }} onClick={() => remove(clear)}>Clear filters</Button>}
      {freshness}
    </div>
  );
}

function ReportFilters({ count, children }: { count: number; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const anchor = root.current;
    const dialog = panel.current;
    if (!open || !anchor || !dialog) return;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const below = window.innerHeight - box.bottom - 14;
      const above = box.top - 14;
      const up = below < dialog.scrollHeight && above > below;
      dialog.style.maxHeight = Math.max(0, up ? above : below) + 'px';
      dialog.style.top = up ? 'auto' : 'calc(100% + 6px)';
      dialog.style.bottom = up ? 'calc(100% + 6px)' : 'auto';
      dialog.style.left = Math.max(8 - box.left, Math.min(0, window.innerWidth - box.left - dialog.offsetWidth - 8)) + 'px';
    };
    place();
    dialog.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // Both children portal to body and consume Escape during capture, before this handler.
    const outside = (e: Event) => {
      const target = e.target;
      if (!(target instanceof Element) || root.current?.contains(target) || target.closest('.sm-list, .dp-pop')) return;
      setOpen(false);
      if (e.type === 'mousedown' && !target.closest('input,button,select,a,[tabindex]')) root.current?.querySelector('button')?.focus();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('mousedown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  return (
    <div className="tt-menu-root" ref={root}>
      <Button appearance="secondary" size="sm" style={{ borderColor: 'var(--border-strong)' }} iconBefore="list-filter" aria-label={count ? `Filter ${count}` : 'Filter'} aria-haspopup="dialog"
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        Filter{count > 0 && <span className="tc-filter-count">{count}</span>}
      </Button>
      {open && <div className="tt-menu tc-report-filters" id={id} role="dialog" aria-label="Filters" ref={panel} tabIndex={-1}>
        {children}
      </div>}
    </div>
  );
}

/** Daily and Detail share these controls but keep their own URL and local state policies. */
export function CaseFilters({ files, group, file, devices, device, families, family, pics, pic, from, to,
  onFile, onDevice, onPic, onRange }: {
  files: FileInfo[]; group?: number; file?: number; devices: string[]; device?: string; families?: string[]; family?: string;
  pics: string[]; pic?: string; from?: string; to?: string; onFile: (id?: number) => void;
  onDevice: (device?: string, family?: string) => void; onPic: (pic: string) => void;
  onRange: (range: { from: string; to: string }) => void;
}) {
  const options = (items: string[], current?: string) => current && !items.includes(current) ? [current, ...items] : items;
  return (
    <>
      <Select size="sm" label="File" title={files.find((f) => f.id === file)?.name} value={String(file ?? '')}
        onChange={(value) => onFile(value ? Number(value) : undefined)}
        options={[{ value: '', label: 'Every file' }, ...files.map((f) => ({ value: String(f.id), label: fileLabel(f, group) }))]} />
      <Select size="sm" label="Device" value={device ? 'd:' + device : family ? 'f:' + family : ''}
        onChange={(v) => onDevice(v.startsWith('d:') ? v.slice(2) : undefined, v.startsWith('f:') ? v.slice(2) : undefined)}
        options={[{ value: '', label: 'Every device' },
          ...options(families ?? [], family).map((label) => ({ value: 'f:' + label, label, group: 'Device types' })),
          ...options(devices, device).map((label) => ({ value: 'd:' + label, label, group: families ? 'Devices' : undefined }))]} />
      <Select size="sm" label="PIC" value={pic ?? ''} onChange={onPic}
        options={[{ value: '', label: 'Every PIC' }, ...options(pics, pic).map((value) => ({ value, label: value }))]} />
      <DateRangeField size="sm" label="Dates" from={from ?? ''} to={to ?? ''} onChange={onRange} />
    </>
  );
}
