import { describe, it, expect, beforeEach } from 'vitest';
import {
  getDaysWaiting,
  getUrgencyTier,
  markOrderRemindedToday,
  wasRemindedToday,
  getRemindedTodayMap,
  isRemindedToday,
  getDaysSinceLastReminder,
  getRecentMonthsOptions,
  getCurrentMonthLabel,
} from './reminders';

describe('reminders helpers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('calculates days waiting preferring statusChangedAt over deliveryDate', () => {
    const now = Date.parse('2026-12-27T15:00:00Z');
    expect(getDaysWaiting({ statusChangedAt: '2026-11-27T10:00:00Z', deliveryDate: '2026-12-20' }, now)).toBe(30);
    expect(getDaysWaiting({ statusChangedAt: null, deliveryDate: '2026-12-17' }, now)).toBe(10);
    expect(getDaysWaiting({ statusChangedAt: null, deliveryDate: '2027-01-05' }, now)).toBe(0);
  });

  it('classifies urgency tier accurately', () => {
    expect(getUrgencyTier(7)).toBe('warning');
    expect(getUrgencyTier(29)).toBe('warning');
    expect(getUrgencyTier(30)).toBe('urgent');
    expect(getUrgencyTier(89)).toBe('urgent');
    expect(getUrgencyTier(90)).toBe('critical');
    expect(getUrgencyTier(140)).toBe('critical');
  });

  it('marks reminders per day and prunes previous days', () => {
    const day1 = Date.parse('2026-12-26T15:00:00Z');
    const day2 = Date.parse('2026-12-27T15:00:00Z');

    markOrderRemindedToday('ord-1', day1);
    expect(wasRemindedToday('ord-1', day1)).toBe(true);
    expect(wasRemindedToday('ord-2', day1)).toBe(false);

    // Día siguiente: limpia automáticamente
    expect(wasRemindedToday('ord-1', day2)).toBe(false);
    expect(getRemindedTodayMap(day2)).toEqual({});
  });

  it('checks isRemindedToday combining DB lastRemindedAt and localMap', () => {
    const now = Date.parse('2026-12-30T15:00:00Z');
    expect(isRemindedToday({ id: 'o1', lastRemindedAt: '2026-12-30T12:00:00Z' }, {}, now)).toBe(true);
    expect(isRemindedToday({ id: 'o2', lastRemindedAt: '2026-12-29T12:00:00Z' }, {}, now)).toBe(false);
    expect(isRemindedToday({ id: 'o3', lastRemindedAt: null }, { o3: '2026-12-30' }, now)).toBe(true);
  });

  it('calculates days since last reminder', () => {
    const now = Date.parse('2026-12-30T15:00:00Z');
    expect(getDaysSinceLastReminder(null, now)).toBeNull();
    expect(getDaysSinceLastReminder(undefined, now)).toBeNull();
    expect(getDaysSinceLastReminder('2026-12-30T10:00:00Z', now)).toBe(0);
    expect(getDaysSinceLastReminder('2026-12-29T10:00:00Z', now)).toBe(1);
    expect(getDaysSinceLastReminder('2026-12-25T10:00:00Z', now)).toBe(5);
  });

  it('returns recent months options ordered newest to oldest including year rollover', () => {
    const dec = getRecentMonthsOptions(4, new Date('2026-12-30T15:00:00Z'));
    expect(dec.map((m) => m.financeDate)).toEqual([
      '2026-11-15',
      '2026-10-15',
      '2026-09-15',
      '2026-08-15',
    ]);
    expect(dec.map((m) => m.monthsAgo)).toEqual([1, 2, 3, 4]);
    expect(dec[0].label).toBe('Noviembre');
    expect(dec[0].shortLabel).toBe('Nov');
    expect(getCurrentMonthLabel(new Date('2026-12-30T15:00:00Z'))).toBe('Diciembre');

    const jan = getRecentMonthsOptions(4, new Date('2026-01-15T15:00:00Z'));
    expect(jan.map((m) => m.financeDate)).toEqual([
      '2025-12-15',
      '2025-11-15',
      '2025-10-15',
      '2025-09-15',
    ]);
    expect(jan[0].label).toContain('2025');
  });
});
