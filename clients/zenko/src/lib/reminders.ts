const REMINDERS_KEY = 'zenko_reminders_sent';

export type UrgencyTier = 'warning' | 'urgent' | 'critical';

function localTodayIso(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getDaysWaiting(
  order: { statusChangedAt?: string | null; deliveryDate: string },
  nowMs = Date.now(),
): number {
  const raw = (order.statusChangedAt ?? order.deliveryDate ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return 0;
  const refMs = Date.parse(`${raw}T00:00:00Z`);
  const todayStr = localTodayIso(nowMs);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  if (!Number.isFinite(refMs) || !Number.isFinite(todayMs)) return 0;
  return Math.max(0, Math.floor((todayMs - refMs) / 86_400_000));
}

export function getUrgencyTier(days: number): UrgencyTier {
  if (days >= 90) return 'critical';
  if (days >= 30) return 'urgent';
  return 'warning';
}

export function getRemindedTodayMap(nowMs = Date.now()): Record<string, string> {
  const today = localTodayIso(nowMs);
  try {
    const raw = localStorage.getItem(REMINDERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const cleaned: Record<string, string> = {};
    for (const [id, dateStr] of Object.entries(parsed)) {
      if (dateStr === today) cleaned[id] = dateStr;
    }
    if (Object.keys(cleaned).length !== Object.keys(parsed).length) {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function markOrderRemindedToday(orderId: string, nowMs = Date.now()): void {
  const today = localTodayIso(nowMs);
  try {
    const current = getRemindedTodayMap(nowMs);
    current[orderId] = today;
    localStorage.setItem(REMINDERS_KEY, JSON.stringify(current));
  } catch {
    // Silencioso en modos privados restrictivos
  }
}

export function wasRemindedToday(orderId: string, nowMs = Date.now()): boolean {
  return Boolean(getRemindedTodayMap(nowMs)[orderId]);
}
