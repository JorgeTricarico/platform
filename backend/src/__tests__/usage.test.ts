import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import './setup.js';
import { authHeader } from './setup.js';
import { prisma } from '../db.js';
import {
  normalizeApiPath,
  classifyApiRequest,
  detectDeviceType,
  createUsageTracker,
  flushUsageBuffer,
  _resetUsageBufferForTests,
  _getUsageBufferLengthForTests,
} from '../middleware/usageTracker.js';
import { usageRoutes, _resetUsageRateLimitForTests } from '../routes/usage.js';

const mockPrisma = prisma as unknown as {
  usageEvent: {
    createMany: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  _resetUsageBufferForTests();
  _resetUsageRateLimitForTests();
});

describe('usageTracker helpers', () => {
  it('normalizes UUIDs, numeric IDs and short hex segments', () => {
    expect(normalizeApiPath('/api/public/zenco/order/537')).toBe('/api/public/zenco/order/:id');
    expect(normalizeApiPath('/api/zenco/garments/0941c153-3703-495b-8429-2774ded4e4d1/status')).toBe(
      '/api/zenco/garments/:id/status',
    );
    expect(normalizeApiPath('/api/zenco/garments?filter=listo')).toBe('/api/zenco/garments');
  });

  it('classifies requests by business, actor and feature', () => {
    expect(classifyApiRequest('/api/public/zenco/order/:id', false)).toEqual({
      business: 'zenco',
      actor: 'client',
      feature: 'public_status',
    });
    expect(classifyApiRequest('/api/zenco/garments/:id/status', true)).toEqual({
      business: 'zenco',
      actor: 'staff',
      feature: 'garment_status',
    });
    expect(classifyApiRequest('/api/zenco/garments/abc-123/remind', true)).toEqual({
      business: 'zenco',
      actor: 'staff',
      feature: 'uncollected',
    });
    expect(classifyApiRequest('/api/zenco/finances', true)).toEqual({
      business: 'zenco',
      actor: 'staff',
      feature: 'finances',
    });
    expect(classifyApiRequest('/api/mg_masajes/appointments', true)).toEqual({
      business: 'mg_masajes',
      actor: 'staff',
      feature: 'appointments',
    });
  });

  it('detects device types from User-Agent', () => {
    expect(detectDeviceType('Mozilla/5.0 (compatible; Google-Read-Aloud)')).toBe('bot');
    expect(detectDeviceType('Mozilla/5.0 (Linux; Android 10; Mobile) Chrome/120')).toBe('mobile');
    expect(detectDeviceType('Mozilla/5.0 (iPad; CPU OS 16_0)')).toBe('tablet');
    expect(detectDeviceType('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('desktop');
    expect(detectDeviceType('')).toBe('unknown');
  });
});

describe('usageTracker middleware', () => {
  const trackedApp = express();
  trackedApp.use(createUsageTracker({ forceEnable: true }));
  trackedApp.get('/health', (_req, res) => res.json({ status: 'ok' }));
  trackedApp.get('/api/usage/summary', (_req, res) => res.json({ ok: true }));
  trackedApp.get('/api/errors', (_req, res) => res.json({ ok: true }));
  trackedApp.get('/api/zenco/garments/:id', (_req, res) => res.json({ ok: true }));

  it('skips health, usage, errors and OPTIONS requests', async () => {
    await request(trackedApp).get('/health');
    await request(trackedApp).get('/api/usage/summary');
    await request(trackedApp).get('/api/errors');
    await request(trackedApp).options('/api/zenco/garments/123');
    expect(_getUsageBufferLengthForTests()).toBe(0);
  });

  it('buffers API calls and flushes via createMany', async () => {
    await request(trackedApp).get('/api/zenco/garments/123').set('User-Agent', 'Mozilla/5.0 Android Mobile');
    expect(_getUsageBufferLengthForTests()).toBe(1);

    const flushed = await flushUsageBuffer();
    expect(flushed).toBe(1);
    expect(mockPrisma.usageEvent.createMany).toHaveBeenCalledTimes(1);
    const arg = mockPrisma.usageEvent.createMany.mock.calls[0][0];
    expect(arg.data[0]).toMatchObject({
      business: 'zenco',
      source: 'api',
      event: 'GET /api/zenco/garments/:id',
      feature: 'garments',
      statusCode: 200,
      deviceType: 'mobile',
    });
  });
});

describe('/api/usage routes', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/usage', usageRoutes);

  it('POST /api/usage accepts batch events, sanitizes PII metadata, and returns 202', async () => {
    const res = await request(app)
      .post('/api/usage')
      .send({
        events: [
          {
            business: 'zenco',
            source: 'frontend',
            actor: 'staff',
            event: 'ticket_download',
            feature: 'garments',
            sessionId: 'sess-1',
            deviceType: 'pwa',
            metadata: {
              filter: 'listo',
              phone: '1155551234',
              clientPhone: '5491155551234',
              nested: { password: 'secret', count: 3 },
            },
          },
        ],
      });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: 1 });
    const data = mockPrisma.usageEvent.createMany.mock.calls[0][0].data;
    expect(data[0].metadata).toEqual({ filter: 'listo', nested: { count: 3 } });
  });

  it('POST /api/usage accepts a single event object', async () => {
    const res = await request(app).post('/api/usage').send({
      event: 'page_view',
      feature: 'dashboard',
    });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: 1 });
  });

  it('POST /api/usage rejects invalid payload with 400', async () => {
    const res = await request(app).post('/api/usage').send({});
    expect(res.status).toBe(400);
    expect(mockPrisma.usageEvent.createMany).not.toHaveBeenCalled();
  });

  it('POST /api/usage still returns 202 when DB write fails', async () => {
    mockPrisma.usageEvent.createMany.mockRejectedValueOnce(new Error('DB down'));
    const res = await request(app).post('/api/usage').send({ event: 'page_view' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ accepted: 0 });
  });

  it('POST /api/usage enforces rate limit (60 req/min -> 429)', async () => {
    for (let i = 0; i < 60; i++) {
      const ok = await request(app).post('/api/usage').send({ event: 'page_view' });
      expect(ok.status).toBe(202);
    }
    const blocked = await request(app).post('/api/usage').send({ event: 'page_view' });
    expect(blocked.status).toBe(429);
  });

  it('GET /api/usage/summary requires auth (401 without token)', async () => {
    const res = await request(app).get('/api/usage/summary');
    expect(res.status).toBe(401);
  });

  it('GET /api/usage/summary aggregates endpoints, features, actions and devices', async () => {
    const now = new Date('2026-12-25T15:00:00Z');
    mockPrisma.usageEvent.findMany.mockResolvedValue([
      {
        business: 'zenco',
        source: 'api',
        actor: 'staff',
        event: 'GET /api/zenco/garments',
        feature: 'garments',
        statusCode: 200,
        durationMs: 120,
        deviceType: 'pwa',
        createdAt: now,
      },
      {
        business: 'zenco',
        source: 'api',
        actor: 'staff',
        event: 'GET /api/zenco/garments',
        feature: 'garments',
        statusCode: 500,
        durationMs: 300,
        deviceType: 'pwa',
        createdAt: now,
      },
      {
        business: 'zenco',
        source: 'frontend',
        actor: 'client',
        event: 'public_order_viewed',
        feature: 'public_status',
        statusCode: null,
        durationMs: null,
        deviceType: 'mobile',
        createdAt: now,
      },
    ]);

    const res = await request(app)
      .get('/api/usage/summary?days=7')
      .set('Authorization', authHeader('zenco'));

    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({
      events: 3,
      bySource: { api: 2, frontend: 1 },
      byActor: { staff: 2, client: 1 },
    });
    expect(res.body.byDevice).toEqual({ pwa: 2, mobile: 1 });
    expect(res.body.topEndpoints).toEqual([
      {
        event: 'GET /api/zenco/garments',
        count: 2,
        errorCount: 1,
        avgDurationMs: 210,
        maxDurationMs: 300,
      },
    ]);
    expect(res.body.topFrontendActions).toEqual([
      { event: 'public_order_viewed', feature: 'public_status', count: 1 },
    ]);
    expect(res.body.dailyActivity).toEqual([
      { date: '2026-12-25', api: 2, frontend: 1, staff: 2, client: 1 },
    ]);
  });
});
