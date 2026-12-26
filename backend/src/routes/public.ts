import { Router } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, NotFoundError } from '../middleware/errorHandler.js';
import { enqueueUsageEvent, detectDeviceType } from '../middleware/usageTracker.js';

const router = Router();

interface OrderItemSummaryInput {
  garmentName: string;
  repairType: string;
  description?: string | null;
  price: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function summarizeItems(items: OrderItemSummaryInput[] = []) {
  const garmentName = items.map((i) => i.garmentName).filter(Boolean).join(', ') || 'Prenda';
  const repairType = Array.from(new Set(items.map((i) => i.repairType).filter(Boolean))).join(', ') || 'Arreglo';
  const price = items.reduce((sum, i) => sum + Number(i.price || 0), 0);
  return { garmentName, repairType, price };
}

function diffIsoDates(fromDate: string | null | undefined, toDate: string | null | undefined): number | null {
  if (!fromDate || !toDate) return null;
  const from = fromDate.slice(0, 10);
  const to = toDate.slice(0, 10);
  if (!ISO_DATE_RE.test(from) || !ISO_DATE_RE.test(to)) return null;
  const fromMs = Date.parse(`${from}T12:00:00Z`);
  const toMs = Date.parse(`${to}T12:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * @route GET /api/public/zenco/order/:id
 * @desc Consulta publica de estado de pedido sin autenticacion
 */
router.get('/zenco/order/:id', asyncHandler(async (req, res) => {
  const id = req.params.id as string;
  const rawSrc = typeof req.query.src === 'string' ? req.query.src.trim().slice(0, 30) : '';
  const src = rawSrc || 'direct';
  const deviceType = detectDeviceType(req.headers?.['user-agent']);

  let order;
  const numericId = Number(id);
  const queryType = !isNaN(numericId) && Number.isInteger(numericId)
    ? 'numeric'
    : id.length > 10
      ? 'uuid'
      : 'short';

  if (queryType === 'numeric') {
    // Busqueda por orderNumber (numerico legible)
    order = await prisma.order.findUnique({
      where: { orderNumber: numericId },
      include: { items: true },
    });
  } else if (queryType === 'uuid') {
    // Busqueda por UUID completo
    order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });
  } else {
    // Fallback: busqueda por ID corto (ultimos 6 caracteres) — legacy
    order = await prisma.order.findFirst({
      where: {
        id: { endsWith: id.toLowerCase() },
      },
      include: { items: true },
    });
  }

  if (!order) {
    enqueueUsageEvent({
      business: 'zenco',
      source: 'api',
      actor: 'client',
      event: 'qr_order_not_found',
      feature: 'public_status',
      statusCode: 404,
      deviceType,
      metadata: { queryType, src },
    });
    throw new NotFoundError('No encontramos ningun pedido con ese codigo.');
  }

  // Registrar el scan (fire-and-forget, no bloquea la respuesta)
  prisma.order.update({
    where: { id: order.id },
    data: { scanCount: { increment: 1 }, lastScannedAt: new Date().toISOString() },
  }).catch(() => {});

  // Buscar otras ordenes activas del mismo cliente (no entregadas, no la actual)
  const trimmedPhone = order.clientPhone?.trim();
  const clientClauses: Array<{ clientId: string } | { clientPhone: string }> = [];
  if (order.clientId) clientClauses.push({ clientId: order.clientId });
  if (trimmedPhone) clientClauses.push({ clientPhone: trimmedPhone });

  let otherActiveOrders: Array<{
    orderNumber: number;
    garmentName: string;
    repairType: string;
    status: string;
    deliveryDate: string;
  }> = [];

  if (clientClauses.length > 0) {
    const otherOrders = await prisma.order.findMany({
      where: {
        ...(clientClauses.length === 1 ? clientClauses[0] : { OR: clientClauses }),
        id: { not: order.id },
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
      orderBy: { deliveryDate: 'asc' },
      take: 5,
    });

    otherActiveOrders = otherOrders.map((o) => {
      const s = summarizeItems(o.items);
      return {
        orderNumber: o.orderNumber,
        garmentName: s.garmentName,
        repairType: s.repairType,
        status: o.status,
        deliveryDate: o.deliveryDate,
      };
    });
  }

  const orderItems = order.items ?? [];
  const summary = summarizeItems(orderItems);
  const todayIso = new Date().toISOString().slice(0, 10);

  enqueueUsageEvent({
    business: 'zenco',
    source: 'api',
    actor: 'client',
    event: 'qr_order_scan',
    feature: 'public_status',
    statusCode: 200,
    deviceType,
    metadata: {
      orderNumber: order.orderNumber,
      orderId: order.id,
      clientId: order.clientId ?? null,
      status: order.status,
      scanNumber: (order.scanCount ?? 0) + 1,
      src,
      itemsCount: orderItems.length,
      hasRemainingBalance: summary.price - Number(order.deposit || 0) > 0,
      daysSinceIntake: diffIsoDates(order.intakeDate, todayIso),
      daysUntilDelivery: diffIsoDates(todayIso, order.deliveryDate),
    },
  });

  // Devolvemos solo informacion no sensible para el cliente
  res.json({
    id: order.id,
    orderNumber: order.orderNumber,
    clientName: order.clientName,
    garmentName: summary.garmentName,
    repairType: summary.repairType,
    status: order.status,
    deliveryDate: order.deliveryDate,
    price: summary.price,
    deposit: order.deposit,
    items: orderItems.map((item) => ({
      garmentName: item.garmentName,
      repairType: item.repairType,
      description: item.description,
      price: item.price,
    })),
    otherActiveOrders,
  });
}));

export { router as publicRoutes };
