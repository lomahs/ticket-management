import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Select } from '../shared/ds';
import { SelectMenus } from '../shared/ui/SelectMenus';

function Form({ onPick = () => {} }: { onPick?: (v: string) => void }) {
  const [type, setType] = useState('sub');
  const [way, setWay] = useState('later');
  return (
    <div>
      <SelectMenus />
      <Select aria-label="Type" value={type} onChange={(v) => { setType(v); onPick(v); }} options={[
        { value: 'sub', label: 'Sub-tasks' }, { value: 'task', label: 'Tasks' }, { value: 'all', label: 'Tasks and sub-tasks', disabled: true },
        { value: 'x', label: 'Archived', group: 'Old' },
      ]} />
      {/* a raw select (a table cell) gets the same list */}
      <select aria-label="Direction" value={way} onChange={(e) => setWay(e.target.value)}>
        <option value="later">later</option><option value="earlier">earlier</option>
      </select>
      <button>Outside</button>
    </div>
  );
}

const type = () => screen.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement;
const list = () => screen.getByRole('listbox', { name: 'Type' });

afterEach(cleanup);

describe('select option list', () => {
  it('opens the app-style list instead of the browser one, with the picked option checked', () => {
    render(<Form />);
    fireEvent.mouseDown(type());
    expect(list().className).toContain('sm-list');
    const opts = within(list()).getAllByRole('option');
    expect(opts.map((o) => o.textContent)).toEqual(['Sub-tasks', 'Tasks', 'Tasks and sub-tasks', 'Archived']);
    expect(opts[0].getAttribute('aria-selected')).toBe('true');
    expect(opts[2].getAttribute('aria-disabled')).toBe('true');
    expect(within(within(list()).getByRole('group', { name: 'Old' })).getByRole('option').textContent).toBe('Archived');
    expect(type().getAttribute('aria-expanded')).toBe('true');
  });

  it('picks an option: the select changes as if the user chose it, and the list closes', () => {
    const picked: string[] = [];
    render(<Form onPick={(v) => picked.push(v)} />);
    fireEvent.mouseDown(type());
    fireEvent.click(within(list()).getByRole('option', { name: 'Tasks' }));
    expect(picked).toEqual(['task']);
    expect(type().value).toBe('task');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('does not pick a disabled option', () => {
    const picked: string[] = [];
    render(<Form onPick={(v) => picked.push(v)} />);
    fireEvent.mouseDown(type());
    fireEvent.click(within(list()).getByRole('option', { name: 'Tasks and sub-tasks' }));
    expect(picked).toEqual([]);
  });

  it('works from the keyboard: arrows move, Enter picks, Escape closes', () => {
    const picked: string[] = [];
    render(<Form onPick={(v) => picked.push(v)} />);
    type().focus();
    fireEvent.keyDown(type(), { key: 'ArrowDown' });
    expect(list()).toBeTruthy();
    fireEvent.keyDown(type(), { key: 'ArrowDown' });
    fireEvent.keyDown(type(), { key: 'Enter' });
    expect(picked).toEqual(['task']);
    fireEvent.keyDown(type(), { key: ' ' });
    fireEvent.keyDown(type(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(type());
  });

  it('closes on a press outside', () => {
    render(<Form />);
    fireEvent.mouseDown(type());
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('gives a raw select the same list', () => {
    render(<Form />);
    const dir = screen.getByRole('combobox', { name: 'Direction' }) as HTMLSelectElement;
    fireEvent.mouseDown(dir);
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Direction' })).getByRole('option', { name: 'earlier' }));
    expect(dir.value).toBe('earlier');
  });

  it('leaves a disabled select alone', () => {
    render(<div><SelectMenus /><Select aria-label="Off" disabled value="a" onChange={() => {}} options={[{ value: 'a', label: 'A' }]} /></div>);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Off' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
