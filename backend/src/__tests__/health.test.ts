import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import './setup.js';
import { prisma } from '../db.js';
import { app } from '../index.js';

const mockPrisma = prisma as unknown as {
  $queryRaw: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Health endpoints', () => {
  it('GET /health returns 200 ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.services).toEqual(['zenco', 'mg_masajes']);
  });

  it('GET /health/db returns 200 connected when DB responds', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    const res = await request(app).get('/health/db');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe('connected');
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('GET /health/db returns 503 degraded when DB query fails', async () => {
    mockPrisma.$queryRaw.mockRejectedValue(new Error('DB unreachable'));
    const res = await request(app).get('/health/db');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.db).toBe('error');
  });
});
