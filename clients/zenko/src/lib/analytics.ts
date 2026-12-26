/**
 * Telemetría ligera de uso del frontend.
 *
 * Agrupa eventos en memoria y los envía en batch a `POST /api/usage`
 * usando `keepalive: true`. Nunca bloquea la UI ni lanza excepciones.
 * Desactivada automáticamente en modo `test` (salvo override explícito).
 */

import { API_BASE } from '../services/config';
import { BUSINESS } from '../config/business';

export type UsageActor = 'staff' | 'client' | 'anonymous';

export interface TrackEventOptions {
  feature?: string;
  actor?: UsageActor;
  durationMs?: number;
  metadata?: Record<string, unknown>;
}

interface AnalyticsPayload {
  business: string;
  source: 'frontend';
  actor: UsageActor;
  event: string;
  feature?: string;
  durationMs?: number;
  userName?: string;
  sessionId: string;
  deviceType: string;
  metadata?: Record<string, unknown>;
}

const SESSION_KEY = 'zenko_session_id';
const MAX_QUEUE = 30;
const FLUSH_DELAY_MS = 3000;

let queue: AnalyticsPayload[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let enabledOverride: boolean | null = null;
let lifecycleInstalled = false;

function isEnabled(): boolean {
  if (enabledOverride !== null) return enabledOverride;
  return import.meta.env.MODE !== 'test';
}

function getSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(SESSION_KEY, generated);
    return generated;
  } catch {
    return 'ephemeral';
  }
}

export function detectFrontendDeviceType(): 'pwa' | 'tablet' | 'mobile' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  const isStandalone =
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  if (isStandalone) return 'pwa';
  const ua = navigator.userAgent || '';
  if (/ipad|tablet/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone/i.test(ua)) return 'mobile';
  return 'desktop';
}

function getCurrentUserInfo(): { userName?: string; hasToken: boolean } {
  try {
    const token = localStorage.getItem('auth_token');
    if (!token) return { hasToken: false };
    const parts = token.split('.');
    if (parts.length < 2) return { hasToken: true };
    const payload = JSON.parse(atob(parts[1])) as { name?: string; email?: string };
    return { userName: payload.name ?? payload.email ?? undefined, hasToken: true };
  } catch {
    return { hasToken: false };
  }
}

function inferActor(hasToken: boolean): UsageActor {
  if (typeof window !== 'undefined' && window.location.search.includes('view=status')) {
    return 'client';
  }
  return hasToken ? 'staff' : 'anonymous';
}

function ensureLifecycleFlush(): void {
  if (lifecycleInstalled || typeof window === 'undefined' || typeof document === 'undefined') return;
  lifecycleInstalled = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flush();
    }
  });
  window.addEventListener('pagehide', () => {
    void flush();
  });
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, FLUSH_DELAY_MS);
}

async function flush(): Promise<void> {
  if (queue.length === 0) return;
  const batch = queue.splice(0, MAX_QUEUE);
  try {
    await fetch(`${API_BASE}/api/usage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: batch }),
      keepalive: true,
    });
  } catch {
    // Silencioso: la telemetría jamás debe afectar la app
  }
}

export function trackEvent(event: string, options: TrackEventOptions = {}): void {
  if (!isEnabled() || !event) return;
  if (queue.length >= MAX_QUEUE) return;
  ensureLifecycleFlush();

  const { userName, hasToken } = getCurrentUserInfo();
  queue.push({
    business: BUSINESS.slug,
    source: 'frontend',
    actor: options.actor ?? inferActor(hasToken),
    event: event.slice(0, 200),
    feature: options.feature,
    durationMs: options.durationMs !== undefined ? Math.max(0, Math.round(options.durationMs)) : undefined,
    userName,
    sessionId: getSessionId(),
    deviceType: detectFrontendDeviceType(),
    metadata: options.metadata,
  });

  if (queue.length >= MAX_QUEUE) {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flush();
  } else {
    scheduleFlush();
  }
}

export function trackPageView(tab: string): void {
  trackEvent('page_view', { feature: tab, metadata: { tab } });
}

// ─── Test helpers ────────────────────────────────────────────────────────────

export function __setAnalyticsEnabledForTests(enabled: boolean | null): void {
  enabledOverride = enabled;
}

export function __clearAnalyticsQueueForTests(): void {
  queue = [];
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

export function __getAnalyticsQueueForTests(): readonly AnalyticsPayload[] {
  return queue;
}

export async function __flushAnalyticsNowForTests(): Promise<void> {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flush();
}
