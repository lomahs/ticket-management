import { describe, expect, it } from 'vitest';
import type { Me } from '../shared/api/types';
import { homeOf, inDevices, visibleAdmin, visibleDeviceTabs, visibleGlobal, visibleTabs } from '../shared/nav';
import meAdmin from './fixtures/me-admin.json';

const admin = meAdmin as unknown as Me;
const withPerm = (perm: Me['permissions']): Me => ({ ...admin, admin: false, permissions: { ...admin.permissions, ...perm } });

describe('nav lists', () => {
  it('lists the tabs in the spec order', () => {
    expect(visibleTabs(admin).map((n) => n.label)).toEqual(['Overview', 'Daily', 'Function matrix', 'Tickets', 'Ticket check', 'Planning', 'Effort', 'Testing']);
  });

  it('keeps My Work and Calendar out of the tabs', () => {
    expect(visibleGlobal(admin).map((n) => n.label)).toEqual(['My Work', 'Calendar']);
  });

  it('shows the admin links to the admin only', () => {
    expect(visibleAdmin(admin).map((n) => n.label)).toEqual(['Onboarding', 'Users', 'Settings']);
    expect(visibleAdmin({ ...admin, admin: false })).toEqual([]);
  });

  it('lists the Devices tabs, none without read on Devices', () => {
    expect(visibleDeviceTabs(withPerm({ devices: 'read' })).map((n) => n.label)).toEqual(['Devices', 'Requests', 'History', 'Settings']);
    expect(visibleDeviceTabs(withPerm({ devices: 'none' }))).toEqual([]);
    expect(inDevices('/devices/requests')).toBe(true);
    expect(inDevices('/my-work')).toBe(false);
  });

  it('hides a tab whose feature is none', () => {
    expect(visibleTabs(withPerm({ matrix: 'none' })).map((n) => n.label)).not.toContain('Function matrix');
  });

  it("keeps home on today's order", () => {
    expect(homeOf(admin)).toBe('/my-work');
    expect(homeOf(withPerm({ my_work: 'none' }))).toBe('/matrix');
  });
});
