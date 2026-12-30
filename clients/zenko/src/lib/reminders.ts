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

function toLocalDateIso(isoOrDate: string): string | null {
  if (!isoOrDate) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const parsed = Date.parse(isoOrDate);
  if (!Number.isFinite(parsed)) return null;
  return localTodayIso(parsed);
}

export function isRemindedToday(
  order: { id: string; lastRemindedAt?: string | null },
  localMap: Record<string, string> = {},
  nowMs = Date.now(),
): boolean {
  if (localMap[order.id]) return true;
  if (!order.lastRemindedAt) return false;
  return toLocalDateIso(order.lastRemindedAt) === localTodayIso(nowMs);
}

export function getDaysSinceLastReminder(
  lastRemindedAt?: string | null,
  nowMs = Date.now(),
): number | null {
  if (!lastRemindedAt) return null;
  const refStr = toLocalDateIso(lastRemindedAt);
  if (!refStr) return null;
  const refMs = Date.parse(`${refStr}T00:00:00Z`);
  const todayMs = Date.parse(`${localTodayIso(nowMs)}T00:00:00Z`);
  if (!Number.isFinite(refMs) || !Number.isFinite(todayMs)) return null;
  return Math.max(0, Math.floor((todayMs - refMs) / 86_400_000));
}

export interface MonthOption {
  key: string;
  label: string;
  shortLabel: string;
  financeDate: string;
  monthsAgo: number;
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const MONTH_SHORT_NAMES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

export function getCurrentMonthLabel(now = new Date()): string {
  return MONTH_NAMES[now.getMonth()];
}

export function getRecentMonthsOptions(count = 4, now = new Date()): MonthOption[] {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const options: MonthOption[] = [];

  for (let i = 1; i <= count; i++) {
    const d = new Date(currentYear, currentMonth - i, 1);
    const y = d.getFullYear();
    const m = d.getMonth();
    const mm = String(m + 1).padStart(2, '0');
    const yearSuffix = y !== currentYear ? ` ${y}` : '';
    options.push({
      key: `${y}-${mm}`,
      label: `${MONTH_NAMES[m]}${yearSuffix}`,
      shortLabel: `${MONTH_SHORT_NAMES[m]}${yearSuffix}`,
      financeDate: `${y}-${mm}-15`,
      monthsAgo: i,
    });
  }

  return options;
}
