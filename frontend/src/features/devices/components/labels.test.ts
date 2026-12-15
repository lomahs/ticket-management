import { describe, expect, it } from 'vitest';
import { dateTime } from './labels';

describe('dateTime', () => {
  it('shows a local date-time as it is', () => {
    expect(dateTime('2026-10-06T18:00:00')).toBe('2026-10-06 18:00');
  });

  it('shows an instant in local time, whatever offset it is written with', () => {
    expect(dateTime('2026-10-07T16:06:34.197Z')).toBe(dateTime('2026-10-07T23:06:34.197+07:00'));
    expect(dateTime('2026-10-07T16:06:34.197Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
