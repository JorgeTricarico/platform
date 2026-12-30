import { API_URL, API_BASE } from './config';
export { API_URL };
import { BUSINESS } from '../config/business';

import { getCachedData, setCachedData, queueMutation } from './db';

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const token = localStorage.getItem('auth_token');
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function cachedFetch<T>(url: string): Promise<T> {
  try {
    const res = await fetch(url, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    setCachedData(url, data);
    return data;
  } catch (err) {
    const cached = await getCachedData<T>(url);
    if (cached) return cached;
    throw err;
  }
}

async function mutationFetch(url: string, method: string, body?: unknown): Promise<Response> {
  try {
    const res = await fetch(url, {
      method,
      headers: getAuthHeaders(body ? { 'Content-Type': 'application/json' } : undefined),
      body: body ? JSON.stringify(body) : undefined,
    });
    return res;
  } catch (err) {
    if (!navigator.onLine) {
      await queueMutation({ url, method, body: body ? JSON.stringify(body) : undefined });
      return new Response(JSON.stringify({ offline: true, queued: true }), { status: 202 });
    }
    throw err;
  }
}

export interface OrderItem {
  id: string;
  orderId: string;
  garmentName: string;
  repairType: string;
  description: string;
  price: number;
}

export interface DBGarment {
  id: string;
  orderNumber: number;
  clientName: string;
  clientPhone: string;
  status: string;
  statusChangedAt?: string | null;
  intakeDate: string;
  deliveryDate: string;
  deposit?: number;
  location?: string;
  scanCount?: number;
  lastScannedAt?: string;
  lastRemindedAt?: string | null;
  reminderCount?: number;
  items: OrderItem[];
}

/** Precio total de la orden = suma de items */
export function orderTotal(order: DBGarment): number {
  return (order.items ?? []).reduce((sum, item) => sum + item.price, 0);
}

export interface DBFinance {
  id: string;
  date: string;
  type: string;
  category: string;
  amount: number;
  description: string;
}

export interface DashboardData {
  byStatus: Record<string, number>;
  todayDeliveries: DBGarment[];
  upcomingDeliveries: DBGarment[];
  monthlyIncome: number;
  monthlyExpenses: number;
}

export const fetchDashboard = async (): Promise<DashboardData> => {
  return cachedFetch<DashboardData>(`${API_URL}/dashboard`);
};

export const fetchGarments = async (): Promise<DBGarment[]> => {
  return cachedFetch<DBGarment[]>(`${API_URL}/garments`);
};

export const fetchFinances = async (month?: string): Promise<DBFinance[]> => {
  const params = month ? `?month=${month}` : '';
  return cachedFetch<DBFinance[]>(`${API_URL}/finances${params}`);
};

export interface StaleGarment extends DBGarment {}

export const fetchStaleGarments = async (minDays?: number): Promise<StaleGarment[]> => {
  const qs = minDays !== undefined ? `?minDays=${encodeURIComponent(String(minDays))}` : '';
  return cachedFetch<StaleGarment[]>(`${API_URL}/dashboard/stale-garments${qs}`);
};

export interface CreateOrderPayload {
  clientName: string;
  clientPhone: string;
  deliveryDate: string;
  intakeDate?: string;
  deposit?: number;
  location?: string;
  status?: string;
  items: Array<{ garmentName: string; repairType: string; description: string; price: number }>;
}

export const createGarment = async (data: CreateOrderPayload): Promise<DBGarment> => {
  const res = await mutationFetch(`${API_URL}/garments`, 'POST', data);
  if (!res.ok && res.status !== 202) throw new Error("Error al guardar la orden");
  return res.json();
};

export const updateGarment = async (id: string, data: CreateOrderPayload): Promise<DBGarment> => {
  const res = await mutationFetch(`${API_URL}/garments/${id}`, 'PUT', data);
  if (!res.ok && res.status !== 202) throw new Error("Error al actualizar la orden");
  return res.json();
};

export interface UpdateGarmentStatusResult extends DBGarment {
  /** Cuando el status no cambió (re-scan al mismo estado) el backend responde unchanged. */
  unchanged?: boolean;
  /** Cantidad de órdenes 'entregado' previas del cliente (excluyendo la actual). Solo presente cuando status -> listo. */
  previousDeliveries?: number;
  /** Modo de mensaje WhatsApp recomendado. Solo presente cuando status -> listo. */
  messageMode?: 'long' | 'short';
}

export interface UpdateGarmentStatusOptions {
  skipFinance?: boolean;
  financeDate?: string;
}

export const updateGarmentStatus = async (
  id: string,
  status: string,
  options?: UpdateGarmentStatusOptions,
): Promise<UpdateGarmentStatusResult> => {
  const payload: { status: string; skipFinance?: boolean; financeDate?: string } = { status };
  if (options?.skipFinance !== undefined) payload.skipFinance = options.skipFinance;
  if (options?.financeDate) payload.financeDate = options.financeDate;
  const res = await mutationFetch(`${API_URL}/garments/${id}/status`, 'PUT', payload);
  if (!res.ok && res.status !== 202) throw new Error("Error al actualizar estado");
  return res.json();
};

export const recordGarmentReminder = async (id: string): Promise<DBGarment | null> => {
  const res = await mutationFetch(`${API_URL}/garments/${id}/remind`, 'POST', {});
  if (res.status === 202) return null;
  if (!res.ok) throw new Error("Error al registrar recordatorio");
  return res.json();
};

export const deleteGarment = async (id: string): Promise<void> => {
  const res = await mutationFetch(`${API_URL}/garments/${id}`, 'DELETE');
  if (!res.ok && res.status !== 202) throw new Error("Error al eliminar la orden");
};

export const createFinance = async (data: Partial<DBFinance>): Promise<DBFinance> => {
  const res = await mutationFetch(`${API_URL}/finances`, 'POST', data);
  if (!res.ok && res.status !== 202) throw new Error("Error al guardar el registro");
  return res.json();
};

export const updateFinance = async (id: string, data: Record<string, unknown>): Promise<DBFinance> => {
  const res = await mutationFetch(`${API_URL}/finances/${id}`, 'PUT', data);
  if (!res.ok && res.status !== 202) throw new Error("Error al actualizar el registro");
  return res.json();
};

export const deleteFinance = async (id: string): Promise<void> => {
  const res = await mutationFetch(`${API_URL}/finances/${id}`, 'DELETE');
  if (!res.ok && res.status !== 202) throw new Error("Error al eliminar el registro");
};

// --- CLIENTES ---

export interface DBClient {
  id: string;
  name: string;
  phone: string;
  altPhone?: string;
  email?: string;
  business: string;
  notes?: string;
  createdAt: string;
}

export const fetchClients = async (): Promise<DBClient[]> => {
  return cachedFetch<DBClient[]>(`${API_URL}/clients`);
};

export const searchClients = async (q: string): Promise<DBClient[]> => {
  return cachedFetch<DBClient[]>(`${API_URL}/clients/search?q=${encodeURIComponent(q)}`);
};

export const createClient = async (data: Partial<DBClient>): Promise<DBClient> => {
  const res = await mutationFetch(`${API_URL}/clients`, 'POST', data);
  if (!res.ok && res.status !== 202) throw new Error("Error al registrar cliente");
  return res.json();
};

export const updateClient = async (id: string, data: Partial<DBClient>): Promise<DBClient> => {
  const res = await mutationFetch(`${API_URL}/clients/${id}`, 'PUT', data);
  if (!res.ok && res.status !== 202) throw new Error("Error al actualizar cliente");
  return res.json();
};

export const deleteClient = async (id: string): Promise<void> => {
  const res = await mutationFetch(`${API_URL}/clients/${id}`, 'DELETE');
  if (!res.ok && res.status !== 202) throw new Error("Error al eliminar cliente");
};

export interface ClientOrdersResponse {
  client: DBClient;
  orders: DBGarment[];
  summary: { totalOrders: number; totalGarments: number; garmentsByStatus: Record<string, number> };
}

export const fetchClientOrders = async (clientId: string): Promise<ClientOrdersResponse> => {
  return cachedFetch<ClientOrdersResponse>(`${API_URL}/clients/${clientId}/orders`);
};

// --- NOTIFICACIONES ---

export type NotificationAudience = 'staff' | 'client';

export interface DBNotification {
  id: string;
  clientId: string;
  message: string;
  type: string;
  read: boolean;
  audience?: NotificationAudience;
  createdAt: string;
}

export const fetchNotifications = async (
  clientId: string,
  audience?: NotificationAudience,
): Promise<DBNotification[]> => {
  const qs = audience ? `?audience=${audience}` : '';
  return cachedFetch<DBNotification[]>(`${API_URL}/notifications/${encodeURIComponent(clientId)}${qs}`);
};

export const markNotificationRead = async (id: string): Promise<DBNotification> => {
  const res = await mutationFetch(`${API_URL}/notifications/${id}/read`, 'PATCH');
  if (!res.ok && res.status !== 202) throw new Error("Error al marcar notificacion como leida");
  return res.json();
};

// --- FOTOS DE PRENDAS ---

export interface DBGarmentPhoto {
  id: string;
  garmentId: string;
  filename: string;
  url: string;
  createdAt: string;
}

export const fetchGarmentPhotos = async (garmentId: string): Promise<DBGarmentPhoto[]> => {
  return cachedFetch<DBGarmentPhoto[]>(`${API_URL}/garments/${garmentId}/photos`);
};

export const uploadGarmentPhoto = async (garmentId: string, file: File): Promise<DBGarmentPhoto> => {
  const formData = new FormData();
  formData.append('photo', file);
  const res = await fetch(`${API_URL}/garments/${garmentId}/photos`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: formData,
  });
  if (!res.ok) throw new Error("Error al subir foto");
  return res.json();
};

export const deleteGarmentPhoto = async (garmentId: string, photoId: string): Promise<void> => {
  const res = await mutationFetch(`${API_URL}/garments/${garmentId}/photos/${photoId}`, 'DELETE');
  if (!res.ok && res.status !== 202) throw new Error("Error al eliminar foto");
};
// --- PUBLIC STATUS ---

export interface PublicStatusResponse {
  id: string;
  orderNumber: number;
  clientName: string;
  garmentName: string;
  repairType: string;
  status: string;
  deliveryDate: string;
  price: number;
  deposit: number;
  items?: Array<{
    garmentName: string;
    repairType: string;
    description?: string;
    price: number;
  }>;
  otherActiveOrders?: Array<{
    orderNumber: number;
    garmentName: string;
    repairType: string;
    status: string;
    deliveryDate: string;
  }>;
}

export const fetchPublicStatus = async (id: string, src?: string): Promise<PublicStatusResponse> => {
  const qs = src ? `?src=${encodeURIComponent(src)}` : '';
  const res = await fetch(`${API_BASE}/api/public/${BUSINESS.slug}/order/${id}${qs}`);
  if (!res.ok) throw new Error("No pudimos encontrar el estado de tu pedido.");
  return res.json();
};
