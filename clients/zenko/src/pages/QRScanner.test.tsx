import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import QRScanner from './QRScanner';
import { ToastProvider } from '../components/ToastContext';

const mockJsQR = vi.fn();
vi.mock('jsqr', () => ({
  default: (...args: unknown[]) => mockJsQR(...args),
}));

vi.mock('../services/api', () => ({
  fetchGarments: vi.fn(),
  updateGarmentStatus: vi.fn(),
  recordGarmentReminder: vi.fn().mockResolvedValue({}),
  orderTotal: (g: { items?: Array<{ price: number }> }) =>
    (g.items ?? []).reduce((s: number, i: { price: number }) => s + Number(i.price || 0), 0),
}));

vi.mock('../lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

import { fetchGarments, recordGarmentReminder } from '../services/api';

const mockOrders = [
  {
    id: 'ord-50',
    orderNumber: 50,
    clientName: 'Marta López',
    clientPhone: '5491155556666',
    status: 'listo',
    statusChangedAt: new Date(Date.now() - 40 * 86400000).toISOString(),
    intakeDate: '2026-10-01',
    deliveryDate: '2026-10-10',
    deposit: 5000,
    items: [{ id: 'i1', orderId: 'ord-50', garmentName: 'Tapado', repairType: 'cierre', description: '', price: 25000 }],
  },
  {
    id: 'ord-51',
    orderNumber: 51,
    clientName: 'Carlos Ruiz',
    clientPhone: '5491155557777',
    status: 'entregado',
    statusChangedAt: new Date(Date.now() - 10 * 86400000).toISOString(),
    intakeDate: '2026-11-01',
    deliveryDate: '2026-11-10',
    deposit: 0,
    items: [{ id: 'i2', orderId: 'ord-51', garmentName: 'Saco', repairType: 'ruedo', description: '', price: 15000 }],
  },
];

let rafQueue: FrameRequestCallback[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  rafQueue = [];
  (fetchGarments as ReturnType<typeof vi.fn>).mockResolvedValue(mockOrders);
  mockJsQR.mockReturnValue(null);

  // Stub mediaDevices y canvas
  Object.defineProperty(global.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop: vi.fn() }],
      }),
    },
  });
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
  Object.defineProperty(HTMLMediaElement.prototype, 'videoWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLMediaElement.prototype, 'videoHeight', { configurable: true, get: () => 480 });
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
    drawImage: vi.fn(),
    getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function flushScan(qrText: string) {
  mockJsQR.mockReturnValueOnce({ data: qrText });
  const cbs = rafQueue.splice(0, rafQueue.length);
  await act(async () => {
    for (const cb of cbs) cb(performance.now());
  });
}

describe('QRScanner modo Recordar Retiro', () => {
  it('no se autocierra a los 4s, muestra saldo pendiente real y registra recordatorio al enviar WA', async () => {
    render(<ToastProvider><QRScanner /></ToastProvider>);
    await waitFor(() => expect(fetchGarments).toHaveBeenCalled());
    await waitFor(() => expect(rafQueue.length).toBeGreaterThan(0));

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: /Recordar Retiro/i }));

    await flushScan('50');
    expect(screen.getByText('Marta López')).toBeInTheDocument();
    expect(screen.getByText(/Resta \$20\.000|Saldo pendiente: \$20\.000/)).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(10000); });
    expect(screen.getByRole('link', { name: /Enviar recordatorio por WhatsApp/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: /Enviar recordatorio por WhatsApp/i }));
    expect(recordGarmentReminder).toHaveBeenCalledWith('ord-50');
    expect(screen.queryByText('Marta López')).not.toBeInTheDocument();
  });

  it('no muestra "Pago registrado" cuando escanea una orden ya entregada en modo Recordar', async () => {
    render(<ToastProvider><QRScanner /></ToastProvider>);
    await waitFor(() => expect(fetchGarments).toHaveBeenCalled());
    await waitFor(() => expect(rafQueue.length).toBeGreaterThan(0));

    fireEvent.click(screen.getByRole('button', { name: /Recordar Retiro/i }));
    await flushScan('51');

    expect(screen.getByText('Carlos Ruiz')).toBeInTheDocument();
    expect(screen.queryByText('Pago registrado')).not.toBeInTheDocument();
    expect(screen.getByText(/ya figura como entregada/i)).toBeInTheDocument();
  });
});
