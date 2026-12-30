import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../db.js';

export interface UsageEventInput {
  business: string;
  source: 'api' | 'frontend';
  actor: 'staff' | 'client' | 'anonymous';
  event: string;
  feature?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  userName?: string | null;
  sessionId?: string | null;
  deviceType?: string | null;
  metadata?: Record<string, unknown> | null;
}

const MAX_BUFFER = 200;
const FLUSH_BATCH_SIZE = 20;
const FLUSH_INTERVAL_MS = 5000;

const EXCLUDED_PREFIXES = ['/health', '/api/usage', '/api/errors', '/uploads'];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_ID_REGEX = /^\d+$/;
const SHORT_HEX_REGEX = /^[0-9a-f]{6,12}$/i;

let buffer: UsageEventInput[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function normalizeApiPath(rawPath: string): string {
  const pathOnly = (rawPath || '/').split('?')[0];
  const segments = pathOnly.split('/').filter(Boolean);
  const normalized = segments.map((seg) => {
    if (UUID_REGEX.test(seg) || NUMERIC_ID_REGEX.test(seg) || SHORT_HEX_REGEX.test(seg)) {
      return ':id';
    }
    return seg;
  });
  return `/${normalized.join('/')}`;
}

export function detectDeviceType(userAgent?: string | string[] | null): string {
  const ua = Array.isArray(userAgent) ? userAgent.join(' ') : (userAgent ?? '');
  if (!ua) return 'unknown';
  if (/bot|crawler|spider|google-read-aloud|lighthouse|curl|uptime/i.test(ua)) return 'bot';
  if (/ipad|tablet/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone/i.test(ua)) return 'mobile';
  return 'desktop';
}

export function classifyApiRequest(
  normalizedPath: string,
  hasAuthUser: boolean,
): { business: string; actor: 'staff' | 'client' | 'anonymous'; feature: string } {
  const lower = normalizedPath.toLowerCase();

  if (lower.startsWith('/api/public/zenco/order')) {
    return { business: 'zenco', actor: 'client', feature: 'public_status' };
  }
  if (lower.startsWith('/api/public')) {
    return { business: 'public', actor: 'client', feature: 'public' };
  }
  if (lower.startsWith('/api/auth')) {
    return { business: 'system', actor: hasAuthUser ? 'staff' : 'anonymous', feature: 'auth' };
  }
  if (lower.startsWith('/api/whatsapp')) {
    return { business: 'zenco', actor: 'staff', feature: 'whatsapp' };
  }
  if (lower.startsWith('/api/mg_masajes')) {
    let feature = 'mg_masajes';
    if (lower.includes('/appointments')) feature = 'appointments';
    else if (lower.includes('/finances')) feature = 'finances';
    else if (lower.includes('/clients')) feature = 'clients';
    else if (lower.includes('/patients')) feature = 'patient_records';
    else if (lower.includes('/chat')) feature = 'chat_ai';
    else if (lower.includes('/agent')) feature = 'agent_ai';
    return { business: 'mg_masajes', actor: hasAuthUser ? 'staff' : 'anonymous', feature };
  }
  if (lower.startsWith('/api/zenco')) {
    let feature = 'zenco';
    if (lower.includes('/dashboard')) feature = 'dashboard';
    else if (lower.includes('/photos')) feature = 'garment_photos';
    else if (lower.includes('/garments') && lower.includes('/status')) feature = 'garment_status';
    else if (lower.includes('/garments') && lower.includes('/remind')) feature = 'uncollected';
    else if (lower.includes('/garments')) feature = 'garments';
    else if (lower.includes('/finances')) feature = 'finances';
    else if (lower.includes('/clients')) feature = 'clients';
    else if (lower.includes('/notifications')) feature = 'notifications';
    else if (lower.includes('/chat')) feature = 'chat_ai';
    else if (lower.includes('/analytics')) feature = 'analytics';
    return {
      business: 'zenco',
      actor: lower.includes('/chat') && !hasAuthUser ? 'anonymous' : (hasAuthUser ? 'staff' : 'anonymous'),
      feature,
    };
  }
  return { business: 'system', actor: hasAuthUser ? 'staff' : 'anonymous', feature: 'other' };
}

function scheduleFlush(): void {
  if (process.env.NODE_ENV === 'test') return;
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushUsageBuffer();
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') {
    flushTimer.unref();
  }
}

export async function flushUsageBuffer(): Promise<number> {
  if (buffer.length === 0) return 0;
  const batch = buffer.splice(0, buffer.length);
  try {
    await prisma.usageEvent.createMany({
      data: batch.map((e) => ({
        business: e.business,
        source: e.source,
        actor: e.actor,
        event: e.event.slice(0, 200),
        feature: e.feature ? e.feature.slice(0, 80) : null,
        statusCode: e.statusCode ?? null,
        durationMs: e.durationMs ?? null,
        userName: e.userName ? e.userName.slice(0, 120) : null,
        sessionId: e.sessionId ? e.sessionId.slice(0, 120) : null,
        deviceType: e.deviceType ? e.deviceType.slice(0, 40) : null,
        metadata: (e.metadata ?? undefined) as never,
      })),
    });
    return batch.length;
  } catch (err) {
    console.error('[usageTracker] No se pudo persistir batch de uso:', (err as Error).message);
    return 0;
  }
}

export function enqueueUsageEvent(event: UsageEventInput): void {
  if (buffer.length >= MAX_BUFFER) return;
  buffer.push(event);
  if (buffer.length >= FLUSH_BATCH_SIZE) {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flushUsageBuffer();
  } else {
    scheduleFlush();
  }
}

export function _resetUsageBufferForTests(): void {
  buffer = [];
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

export function _getUsageBufferLengthForTests(): number {
  return buffer.length;
}

export function createUsageTracker(options: { forceEnable?: boolean } = {}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!options.forceEnable && process.env.NODE_ENV === 'test') {
      next();
      return;
    }
    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const rawUrl = (req.originalUrl ?? req.path ?? '/').split('?')[0];
    if (!rawUrl.startsWith('/api/')) {
      next();
      return;
    }
    if (EXCLUDED_PREFIXES.some((prefix) => rawUrl.startsWith(prefix))) {
      next();
      return;
    }

    const start = Date.now();
    res.on('finish', () => {
      try {
        const durationMs = Date.now() - start;
        const routePattern =
          req.baseUrl && typeof req.route?.path === 'string'
            ? `${req.baseUrl}${req.route.path === '/' ? '' : req.route.path}`
            : rawUrl;
        const normalizedPath = normalizeApiPath(routePattern);
        const hasAuthUser = Boolean(req.user && req.user.userId !== 'anonymous');
        const { business, actor, feature } = classifyApiRequest(normalizedPath, hasAuthUser);

        enqueueUsageEvent({
          business,
          source: 'api',
          actor,
          event: `${req.method} ${normalizedPath}`,
          feature,
          statusCode: res.statusCode,
          durationMs,
          userName: req.user?.email && req.user.email !== 'anonymous' ? req.user.email : null,
          deviceType: detectDeviceType(req.headers?.['user-agent']),
        });
      } catch {
        // Nunca romper una request por telemetria
      }
    });

    next();
  };
}

export const usageTracker = createUsageTracker();
