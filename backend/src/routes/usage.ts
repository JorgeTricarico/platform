import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { authenticate } from '../middleware/auth.js';
import { detectDeviceType } from '../middleware/usageTracker.js';

const router = Router();

const MAX_BATCH = 30;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
const ipBuckets: Map<string, number[]> = new Map();

const SENSITIVE_META_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'authorization',
  'phone',
  'clientphone',
  'altphone',
  'email',
  'secret',
]);

const singleEventSchema = z.object({
  business: z.string().min(1).max(60).optional(),
  source: z.enum(['frontend', 'api']).optional(),
  actor: z.enum(['staff', 'client', 'anonymous']).optional(),
  event: z.string().min(1, 'event es requerido').max(200),
  feature: z.string().max(80).optional().nullable(),
  statusCode: z.number().int().min(100).max(599).optional().nullable(),
  durationMs: z.number().int().min(0).max(600_000).optional().nullable(),
  userName: z.string().max(120).optional().nullable(),
  sessionId: z.string().max(120).optional().nullable(),
  deviceType: z.string().max(40).optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional().nullable(),
});

const batchSchema = z.object({
  events: z.array(singleEventSchema).min(1).max(MAX_BATCH),
});

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const fresh = (ipBuckets.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (fresh.length >= RATE_MAX) {
    ipBuckets.set(ip, fresh);
    return false;
  }
  fresh.push(now);
  ipBuckets.set(ip, fresh);
  return true;
}

export function _resetUsageRateLimitForTests(): void {
  ipBuckets.clear();
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

function sanitizeMetadata(value: unknown, depth = 0): unknown {
  if (depth > 3 || value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value.slice(0, 300);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 15).map((item) => sanitizeMetadata(item, depth + 1)).filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_META_KEYS.has(k.toLowerCase())) continue;
      const clean = sanitizeMetadata(v, depth + 1);
      if (clean !== undefined) out[k.slice(0, 60)] = clean;
    }
    return out;
  }
  return undefined;
}

function inspectorOrJwt(req: Request, res: Response, next: NextFunction): void {
  const headerToken = req.headers['x-inspector-token'];
  const envToken = process.env.INSPECTOR_TOKEN;
  if (typeof headerToken === 'string' && envToken && envToken.length > 0 && headerToken === envToken) {
    next();
    return;
  }
  authenticate(req, res, next);
}

/**
 * @route POST /api/usage
 * @desc Ingesta publica (rate-limited) de eventos de telemetria frontend
 */
router.post('/', asyncHandler(async (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Rate limit exceeded' });
    return;
  }

  const parsedBatch = batchSchema.safeParse(req.body);
  let events: Array<z.infer<typeof singleEventSchema>>;

  if (parsedBatch.success) {
    events = parsedBatch.data.events;
  } else {
    const parsedSingle = singleEventSchema.safeParse(req.body);
    if (!parsedSingle.success) {
      res.status(400).json({ error: 'Payload de telemetria invalido' });
      return;
    }
    events = [parsedSingle.data];
  }

  const uaDevice = detectDeviceType(req.headers['user-agent']);

  try {
    await prisma.usageEvent.createMany({
      data: events.map((e) => ({
        business: e.business ?? 'zenco',
        source: e.source ?? 'frontend',
        actor: e.actor ?? 'anonymous',
        event: e.event,
        feature: e.feature ?? null,
        statusCode: e.statusCode ?? null,
        durationMs: e.durationMs ?? null,
        userName: e.userName ?? null,
        sessionId: e.sessionId ?? null,
        deviceType: e.deviceType ?? uaDevice,
        metadata: sanitizeMetadata(e.metadata) as never,
      })),
    });
    res.status(202).json({ accepted: events.length });
  } catch (err) {
    console.error('[Usage] Error persistiendo eventos:', (err as Error).message);
    res.status(202).json({ accepted: 0 });
  }
}));

/**
 * @route GET /api/usage/summary
 * @desc Resumen agregado de uso API + Frontend (protegido con JWT o X-Inspector-Token)
 */
router.get('/summary', inspectorOrJwt, asyncHandler(async (req, res) => {
  const rawDays = Number(req.query.days ?? 30);
  const days = Number.isFinite(rawDays) ? Math.min(Math.max(Math.round(rawDays), 1), 365) : 30;
  const business = typeof req.query.business === 'string' && req.query.business.trim() ? req.query.business.trim() : undefined;

  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await prisma.usageEvent.findMany({
    where: {
      createdAt: { gte: since },
      ...(business ? { business } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 20_000,
  });

  const byActor: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  const byDevice: Record<string, number> = {};
  const byFeature: Record<string, number> = {};
  const dailyMap = new Map<string, { date: string; api: number; frontend: number; staff: number; client: number }>();
  const endpointMap = new Map<string, { event: string; count: number; errorCount: number; totalMs: number; maxMs: number }>();
  const actionMap = new Map<string, { event: string; feature: string | null; count: number }>();

  for (const row of rows) {
    byActor[row.actor] = (byActor[row.actor] ?? 0) + 1;
    bySource[row.source] = (bySource[row.source] ?? 0) + 1;
    const device = row.deviceType ?? 'unknown';
    byDevice[device] = (byDevice[device] ?? 0) + 1;
    if (row.feature) {
      byFeature[row.feature] = (byFeature[row.feature] ?? 0) + 1;
    }

    const dayKey = (row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt)).toISOString().slice(0, 10);
    const day = dailyMap.get(dayKey) ?? { date: dayKey, api: 0, frontend: 0, staff: 0, client: 0 };
    if (row.source === 'api') day.api += 1;
    else day.frontend += 1;
    if (row.actor === 'staff') day.staff += 1;
    if (row.actor === 'client') day.client += 1;
    dailyMap.set(dayKey, day);

    if (row.source === 'api') {
      const ep = endpointMap.get(row.event) ?? { event: row.event, count: 0, errorCount: 0, totalMs: 0, maxMs: 0 };
      ep.count += 1;
      if ((row.statusCode ?? 0) >= 400) ep.errorCount += 1;
      const ms = row.durationMs ?? 0;
      ep.totalMs += ms;
      if (ms > ep.maxMs) ep.maxMs = ms;
      endpointMap.set(row.event, ep);
    } else {
      const key = `${row.event}::${row.feature ?? ''}`;
      const act = actionMap.get(key) ?? { event: row.event, feature: row.feature ?? null, count: 0 };
      act.count += 1;
      actionMap.set(key, act);
    }
  }

  const topEndpoints = Array.from(endpointMap.values())
    .map((ep) => ({
      event: ep.event,
      count: ep.count,
      errorCount: ep.errorCount,
      avgDurationMs: ep.count > 0 ? Math.round(ep.totalMs / ep.count) : 0,
      maxDurationMs: ep.maxMs,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);

  const topFeatures = Object.entries(byFeature)
    .map(([feature, count]) => ({ feature, count }))
    .sort((a, b) => b.count - a.count);

  const topFrontendActions = Array.from(actionMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);

  const dailyActivity = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  res.json({
    days,
    since: since.toISOString(),
    totals: {
      events: rows.length,
      bySource,
      byActor,
    },
    byDevice,
    topFeatures,
    topEndpoints,
    topFrontendActions,
    dailyActivity,
  });
}));

export { router as usageRoutes };
