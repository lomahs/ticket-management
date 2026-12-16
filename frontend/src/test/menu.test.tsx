import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Menu, MenuItem } from '../shared/ui/Menu';

function renderMenu() {
  return render(
    <div>
      <Menu label="Account" button="HM">{(close) => <MenuItem onSelect={close}>Sign out</MenuItem>}</Menu>
      <button>Outside</button>
    </div>,
  );
}

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Account' }));

afterEach(cleanup);

describe('Menu', () => {
  it('does not open a disabled trigger', () => {
    render(<Menu label="Account" button="HM" disabled>{() => 'Sign out'}</Menu>);
    expect((screen.getByRole('button', { name: 'Account' }) as HTMLButtonElement).disabled).toBe(true);
    open();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes an open menu when disabled and stays closed when enabled again', () => {
    const menu = (disabled: boolean) => <Menu label="Account" button="HM" disabled={disabled}>{() => 'Sign out'}</Menu>;
    const { rerender } = render(menu(false));
    open();
    expect(screen.getByRole('menu')).toBeTruthy();
    rerender(menu(true));
    expect(screen.queryByRole('menu')).toBeNull();
    rerender(menu(false));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens on click and lists its items', () => {
    renderMenu();
    expect(screen.queryByRole('menu')).toBeNull();
    open();
    expect(screen.getByRole('menu', { name: 'Account' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Account' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('closes on Escape and gives focus back', () => {
    renderMenu();
    open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account' }));
  });

  it('closes on a click outside', () => {
    renderMenu();
    open();
    fireEvent.mouseDown(screen.getByText('Outside'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('stays open on a click inside', () => {
    renderMenu();
    open();
    fireEvent.mouseDown(screen.getByRole('menu'));
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('closes when an item is chosen', () => {
    renderMenu();
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
