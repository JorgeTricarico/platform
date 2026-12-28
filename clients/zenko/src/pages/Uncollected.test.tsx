import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Uncollected from './Uncollected';
import { ToastProvider } from '../components/ToastContext';
import { BUSINESS } from '../config';

vi.mock('../services/api', () => ({
  fetchStaleGarments: vi.fn(),
  updateGarmentStatus: vi.fn(),
  orderTotal: (g: { items?: Array<{ price: number }> }) =>
    (g.items ?? []).reduce((s: number, i: { price: number }) => s + Number(i.price || 0), 0),
}));

vi.mock('../lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

import { fetchStaleGarments, updateGarmentStatus } from '../services/api';
import { trackEvent } from '../lib/analytics';

const daysAgoIso = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const mockStale = [
  {
    id: 'ord-12',
    orderNumber: 12,
    clientName: 'Lucía Fernández',
    clientPhone: '1155551111',
    status: 'listo',
    intakeDate: daysAgoIso(20),
    deliveryDate: daysAgoIso(12),
    deposit: 2000,
    items: [{ id: 'i1', orderId: 'ord-12', garmentName: 'Camisa Blanca', repairType: 'botones', description: '', price: 7000 }],
  },
  {
    id: 'ord-45',
    orderNumber: 45,
    clientName: 'Martín Gómez',
    clientPhone: '1155552222',
    status: 'listo',
    intakeDate: daysAgoIso(50),
    deliveryDate: daysAgoIso(40),
    deposit: 0,
    items: [{ id: 'i2', orderId: 'ord-45', garmentName: 'Jean Azul', repairType: 'ruedo', description: '', price: 15000 }],
  },
  {
    id: 'ord-99',
    orderNumber: 99,
    clientName: 'Silvia Castro',
    clientPhone: '1155553333',
    status: 'listo',
    intakeDate: daysAgoIso(120),
    deliveryDate: daysAgoIso(105),
    deposit: 10000,
    items: [{ id: 'i3', orderId: 'ord-99', garmentName: 'Tapado Negro', repairType: 'cierre', description: '', price: 32000 }],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  (fetchStaleGarments as ReturnType<typeof vi.fn>).mockResolvedValue(mockStale);
  (updateGarmentStatus as ReturnType<typeof vi.fn>).mockResolvedValue({ ...mockStale[0], status: 'entregado' });
});

describe('Uncollected page', () => {
  it('muestra las prendas reales, días esperando y saldo pendiente', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);

    await waitFor(() => {
      expect(screen.getByText('Silvia Castro')).toBeInTheDocument();
    });
    expect(screen.getByText(/Tapado Negro/)).toBeInTheDocument();
    expect(screen.getByText(/Jean Azul/)).toBeInTheDocument();
    expect(screen.getByText(/Camisa Blanca/)).toBeInTheDocument();
    expect(screen.getByText(/105 días/)).toBeInTheDocument();
    expect(screen.getByText(/Resta \$22\.000/)).toBeInTheDocument();
  });

  it('filtra correctamente por +30 días y +90 días', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Lucía Fernández')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /\+1 mes \(30d\)/i }));
    expect(screen.queryByText('Lucía Fernández')).not.toBeInTheDocument();
    expect(screen.getByText('Martín Gómez')).toBeInTheDocument();
    expect(screen.getByText('Silvia Castro')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\+90 días/i }));
    expect(screen.queryByText('Martín Gómez')).not.toBeInTheDocument();
    expect(screen.getByText('Silvia Castro')).toBeInTheDocument();
  });

  it('genera link de WhatsApp con aviso de 90 días y marca "Recordado hoy" al clickear', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    const remindLinks = screen.getAllByRole('link', { name: /Recordar/i });
    const expectedMsg = BUSINESS.whatsappReminderMsg('Silvia Castro', 'Tapado Negro', { daysWaiting: 105 });
    expect(remindLinks[0].getAttribute('href')).toContain(encodeURIComponent(expectedMsg));
    expect(expectedMsg).toContain('Como pasaron más de 90 días');

    fireEvent.click(remindLinks[0]);
    expect(screen.getByText('Recordado hoy ✓')).toBeInTheDocument();
  });

  it('marca la prenda como entregada al clickear "Ya retiró" y la quita de la lista', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    const buttons = screen.getAllByRole('button', { name: /Ya retiró/i });
    fireEvent.click(buttons[0]);

    await waitFor(() => {
      expect(updateGarmentStatus).toHaveBeenCalledWith('ord-99', 'entregado');
      expect(screen.queryByText('Silvia Castro')).not.toBeInTheDocument();
    });
  });

  it('filtra con el buscador por nombre o prenda', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Lucía Fernández')).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText(/Buscar por cliente/i), { target: { value: 'ruedo' } });
    expect(screen.getByText('Martín Gómez')).toBeInTheDocument();
    expect(screen.queryByText('Lucía Fernández')).not.toBeInTheDocument();
    expect(screen.queryByText('Silvia Castro')).not.toBeInTheDocument();
  });

  it('registra métricas de filtro, ocultar recordados, recordatorio y entrega sin PII', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /\+90 días/i }));
    expect(trackEvent).toHaveBeenCalledWith('uncollected_filter_click', {
      feature: 'uncollected',
      metadata: { minDays: 90, count: 1 },
    });

    fireEvent.click(screen.getByRole('checkbox', { name: /Ocultar recordados hoy/i }));
    expect(trackEvent).toHaveBeenCalledWith('uncollected_hide_reminded_toggle', {
      feature: 'uncollected',
      metadata: { enabled: true },
    });

    const remindLink = screen.getByRole('link', { name: /Recordar/i });
    fireEvent.click(remindLink);
    expect(trackEvent).toHaveBeenCalledWith('reminder_whatsapp_click', {
      feature: 'uncollected',
      metadata: {
        daysWaiting: 105,
        tier: 'critical',
        isResend: false,
        hasRemainingBalance: true,
      },
    });

    // Al activar "Ocultar recordados hoy", desactivamos para volver a ver la orden y marcarla entregada
    fireEvent.click(screen.getByRole('checkbox', { name: /Ocultar recordados hoy/i }));
    fireEvent.click(screen.getByRole('button', { name: /Ya retiró/i }));
    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith('uncollected_mark_delivered', {
        feature: 'uncollected',
        metadata: {
          daysWaiting: 105,
          tier: 'critical',
          wasRemindedToday: true,
        },
      });
    });
  });
});
