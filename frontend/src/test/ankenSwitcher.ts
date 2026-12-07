/** Drives the top bar's anken switcher (a button that opens a list) the way a user does. */
import { fireEvent, screen, within } from '@testing-library/react';

/** The switcher's button; its `data-value` is the picked key ('' for All my anken). */
export const switcher = async () => screen.findByRole('combobox', { name: 'Anken' });

const listbox = () => screen.getByRole('listbox', { name: 'Anken' });

async function withList<T>(read: (list: HTMLElement) => T): Promise<T> {
  const button = await switcher();
  const wasOpen = button.getAttribute('aria-expanded') === 'true';
  if (!wasOpen) fireEvent.click(button);
  const out = read(listbox());
  if (!wasOpen && screen.queryByRole('listbox', { name: 'Anken' })) fireEvent.click(button);
  return out;
}

/** The names of every option, in order ("All my anken", "PAY-1100 · Payment flow revision", …). */
export const ankenOptions = () => withList((l) => within(l).getAllByRole('option').map((o) => o.getAttribute('aria-label') ?? ''));

/** The options under a group ("Draft · no epic"). */
export const ankenGroup = (label: string) =>
  withList((l) => within(within(l).getByRole('group', { name: label })).getAllByRole('option').map((o) => o.getAttribute('aria-label') ?? ''));

/** Picks the option whose key is `key` ('' for All my anken). */
export async function pickAnken(key: string) {
  const button = await switcher();
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
  const option = within(listbox()).getAllByRole('option').find((o) => o.getAttribute('data-value') === key);
  if (!option) throw new Error(`no anken option ${key}`);
  fireEvent.click(option);
}

/** The picked key ('' for All my anken) and the name shown on the button. */
export const pickedKey = async () => (await switcher()).getAttribute('data-value');
export const pickedLabel = async () => (await switcher()).querySelector('.tt-chip-label')?.textContent ?? '';
