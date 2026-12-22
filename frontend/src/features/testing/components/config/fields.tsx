import { useState } from 'react';
import { IconButton } from '../../../../shared/ds';

/** A list of words typed comma-separated ("NG, 不合格"); empty words are dropped. */
export function WordsField({ label, words, onChange, wide, placeholder = 'word, word' }: {
  label: string; words: string[]; onChange: (words: string[]) => void; wide?: boolean; placeholder?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? words.join(', ');
  return (
    <input className="tc-input" aria-label={label} value={shown} placeholder={placeholder} style={wide ? { minWidth: 260 } : undefined}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(',').map((w) => w.trim()).filter(Boolean)); }}
      onBlur={() => setText(null)} />
  );
}

export function TextCell({ label, value, onChange, mono, onBlur }: { label: string; value: string; onChange: (v: string) => void; mono?: boolean; onBlur?: () => void }) {
  return <input className={'tc-input' + (mono ? ' mono' : '')} aria-label={label} value={value} onBlur={onBlur} onChange={(e) => onChange(e.target.value)} />;
}

/** Up, down and delete for a row of an ordered list (the order is the order rules are tried). */
export function RowMoves({ name, i, count, move, remove, removeLabel }: { name: string; i: number; count: number; move: (from: number, to: number) => void; remove?: () => void; removeLabel?: string }) {
  return (
    <span style={{ display: 'inline-flex', gap: 2 }}>
      <IconButton icon="arrow-up" size="sm" label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, i - 1)} />
      <IconButton icon="arrow-down" size="sm" label={`Move ${name} down`} disabled={i === count - 1} onClick={() => move(i, i + 1)} />
      {remove && <IconButton icon="trash-2" size="sm" label={removeLabel ?? `Delete ${name}`} onClick={remove} />}
    </span>
  );
}

/** Moves item `from` to `to` in place. */
export function moveItem<T>(list: T[], from: number, to: number) {
  const [it] = list.splice(from, 1);
  list.splice(to, 0, it);
}
