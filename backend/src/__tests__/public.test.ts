import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { publicRoutes } from '../routes/public.js';
import '../__tests__/setup.js';
import { flushUsageBuffer, _resetUsageBufferForTests } from '../middleware/usageTracker.js';

// Access the mock prisma from the mocked module
import { prisma } from '../db.js';
const mockPrisma = prisma as unknown as {
  order: {
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  usageEvent: {
    createMany: ReturnType<typeof vi.fn>;
  };
};

const app = express();
app.use(express.json());
app.use('/api/public', publicRoutes);

const baseOrder = {
  id: 'ord-uuid-123',
  orderNumber: 42,
  clientName: 'Ana Perez',
  clientPhone: '1165749397',
  clientId: 'client-uuid-1',
  status: 'listo',
  intakeDate: '2026-05-01',
  deliveryDate: '2026-05-10',
  deposit: 1000,
  scanCount: 5,
  lastScannedAt: '2026-05-01T10:00:00Z',
  items: [
    {
      garmentName: 'Pantalón',
      repairType: 'dobladillo',
      description: 'Dobladillo simple',
      price: 3000,
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  _resetUsageBufferForTests();
});

describe('GET /api/public/zenco/order/:id', () => {
  it('returns order data by orderNumber and includes items', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.status).toBe(200);
    expect(mockPrisma.order.findUnique).toHaveBeenCalledWith({
      where: { orderNumber: 42 },
      include: { items: true },
    });
    expect(res.body.clientName).toBe('Ana Perez');
    expect(res.body.garmentName).toBe('Pantalón');
    expect(res.body.repairType).toBe('dobladillo');
    expect(res.body.price).toBe(3000);
    expect(res.body.status).toBe('listo');
    expect(res.body.items).toEqual([
      {
        garmentName: 'Pantalón',
        repairType: 'dobladillo',
        description: 'Dobladillo simple',
        price: 3000,
      },
    ]);
  });

  it('summarizes multiple items (concat names, dedupe repairTypes, sum prices)', async () => {
    mockPrisma.order.findUnique.mockResolvedValue({
      ...baseOrder,
      items: [
        { garmentName: 'Pantalón', repairType: 'dobladillo', description: 'Cortar 2cm', price: 3000 },
        { garmentName: 'Camisa', repairType: 'cierre', description: 'Cambio cierre', price: 5000 },
        { garmentName: 'Jean', repairType: 'dobladillo', description: 'Original', price: 4000 },
      ],
    });
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.status).toBe(200);
    expect(res.body.garmentName).toBe('Pantalón, Camisa, Jean');
    expect(res.body.repairType).toBe('dobladillo, cierre');
    expect(res.body.price).toBe(12000);
    expect(res.body.items).toHaveLength(3);
  });

  it('falls back safely when items is empty', async () => {
    mockPrisma.order.findUnique.mockResolvedValue({
      ...baseOrder,
      items: [],
    });
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.status).toBe(200);
    expect(res.body.garmentName).toBe('Prenda');
    expect(res.body.repairType).toBe('Arreglo');
    expect(res.body.price).toBe(0);
    expect(res.body.items).toEqual([]);
  });

  it('increments scanCount on every fetch', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });

    await request(app).get('/api/public/zenco/order/42');

    expect(mockPrisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ord-uuid-123' },
        data: expect.objectContaining({
          scanCount: { increment: 1 },
        }),
      })
    );
  });

  it('sets lastScannedAt on fetch', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });

    await request(app).get('/api/public/zenco/order/42');

    expect(mockPrisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastScannedAt: expect.any(String),
        }),
      })
    );
  });

  it('returns 404 when order not found', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(null);

    const res = await request(app).get('/api/public/zenco/order/9999');
    expect(res.status).toBe(404);
  });

  it('does not expose scanCount to public clients', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });
    mockPrisma.order.findMany.mockResolvedValue([]);

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.body.scanCount).toBeUndefined();
    expect(res.body.lastScannedAt).toBeUndefined();
  });

  it('incluye otherActiveOrders seleccionando items (sin campos viejos en Order) y usa OR(clientId, clientPhone)', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });
    mockPrisma.order.findMany.mockResolvedValue([
      {
        orderNumber: 99,
        status: 'en_proceso',
        deliveryDate: '2026-05-20',
        items: [
          { garmentName: 'Camisa', repairType: 'cierre', price: 4000 },
        ],
      },
    ]);

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.status).toBe(200);
    expect(mockPrisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [{ clientId: 'client-uuid-1' }, { clientPhone: '1165749397' }],
          id: { not: 'ord-uuid-123' },
          status: { not: 'entregado' },
        },
        select: {
          orderNumber: true,
          status: true,
          deliveryDate: true,
          items: {
            select: {
              garmentName: true,
              repairType: true,
              price: true,
            },
          },
        },
      })
    );
    expect(res.body.otherActiveOrders).toHaveLength(1);
    expect(res.body.otherActiveOrders[0]).toEqual({
      orderNumber: 99,
      garmentName: 'Camisa',
      repairType: 'cierre',
      status: 'en_proceso',
      deliveryDate: '2026-05-20',
    });
  });

  it('no consulta findMany y devuelve [] si clientPhone y clientId están vacíos', async () => {
    mockPrisma.order.findUnique.mockResolvedValue({
      ...baseOrder,
      clientId: null,
      clientPhone: '   ',
    });
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.status).toBe(200);
    expect(mockPrisma.order.findMany).not.toHaveBeenCalled();
    expect(res.body.otherActiveOrders).toEqual([]);
  });

  it('otherActiveOrders está vacío cuando no hay otras órdenes', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });
    mockPrisma.order.findMany.mockResolvedValue([]);

    const res = await request(app).get('/api/public/zenco/order/42');
    expect(res.status).toBe(200);
    expect(res.body.otherActiveOrders).toBeDefined();
    expect(res.body.otherActiveOrders).toHaveLength(0);
  });

  it('enqueues granular qr_order_scan event without PII on successful scan', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(baseOrder);
    mockPrisma.order.update.mockResolvedValue({ ...baseOrder, scanCount: 6 });
    mockPrisma.order.findMany.mockResolvedValue([]);

    const res = await request(app)
      .get('/api/public/zenco/order/42?src=ticket')
      .set('User-Agent', 'Mozilla/5.0 (Linux; Android 13; Mobile)');
    expect(res.status).toBe(200);

    await flushUsageBuffer();
    expect(mockPrisma.usageEvent.createMany).toHaveBeenCalledTimes(1);
    const evt = mockPrisma.usageEvent.createMany.mock.calls[0][0].data[0];
    expect(evt).toMatchObject({
      business: 'zenco',
      source: 'api',
      actor: 'client',
      event: 'qr_order_scan',
      feature: 'public_status',
      statusCode: 200,
      deviceType: 'mobile',
    });
    expect(evt.metadata).toMatchObject({
      orderNumber: 42,
      orderId: 'ord-uuid-123',
      clientId: 'client-uuid-1',
      status: 'listo',
      scanNumber: 6,
      src: 'ticket',
      itemsCount: 1,
      hasRemainingBalance: true,
    });
    expect(evt.metadata.clientPhone).toBeUndefined();
    expect(evt.metadata.clientName).toBeUndefined();
  });

  it('enqueues qr_order_not_found on 404 scan', async () => {
    mockPrisma.order.findUnique.mockResolvedValue(null);

    const res = await request(app).get('/api/public/zenco/order/9999?src=ticket');
    expect(res.status).toBe(404);

    await flushUsageBuffer();
    expect(mockPrisma.usageEvent.createMany).toHaveBeenCalledTimes(1);
    const evt = mockPrisma.usageEvent.createMany.mock.calls[0][0].data[0];
    expect(evt).toMatchObject({
      business: 'zenco',
      source: 'api',
      actor: 'client',
      event: 'qr_order_not_found',
      feature: 'public_status',
      statusCode: 404,
      metadata: { queryType: 'numeric', src: 'ticket' },
    });
  });
});
