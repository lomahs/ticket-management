import { useState } from 'react';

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
