import { Router } from 'express';
import { prisma } from '../db.js';
import { asyncHandler, NotFoundError } from '../middleware/errorHandler.js';

const router = Router();

interface OrderItemSummaryInput {
  garmentName: string;
  repairType: string;
  description?: string | null;
  price: number;
}

function summarizeItems(items: OrderItemSummaryInput[] = []) {
  const garmentName = items.map((i) => i.garmentName).filter(Boolean).join(', ') || 'Prenda';
  const repairType = Array.from(new Set(items.map((i) => i.repairType).filter(Boolean))).join(', ') || 'Arreglo';
  const price = items.reduce((sum, i) => sum + Number(i.price || 0), 0);
  return { garmentName, repairType, price };
}

/**
 * @route GET /api/public/zenco/order/:id
 * @desc Consulta publica de estado de pedido sin autenticacion
 */
router.get('/zenco/order/:id', asyncHandler(async (req, res) => {
  const id = req.params.id as string;

  let order;
  const numericId = Number(id);
  if (!isNaN(numericId) && Number.isInteger(numericId)) {
    // Busqueda por orderNumber (numerico legible)
    order = await prisma.order.findUnique({
      where: { orderNumber: numericId },
      include: { items: true },
    });
  } else if (id.length > 10) {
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
