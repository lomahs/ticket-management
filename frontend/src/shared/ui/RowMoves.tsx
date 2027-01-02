import { IconButton } from '../ds';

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
