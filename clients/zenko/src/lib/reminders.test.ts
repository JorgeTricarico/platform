import { describe, it, expect, beforeEach } from 'vitest';
import {
  getDaysWaiting,
  getUrgencyTier,
  markOrderRemindedToday,
  wasRemindedToday,
  getRemindedTodayMap,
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
});
