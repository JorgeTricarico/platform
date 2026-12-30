import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Uncollected from './Uncollected';
import { ToastProvider } from '../components/ToastContext';
import { BUSINESS } from '../config';

vi.mock('../services/api', () => ({
  fetchStaleGarments: vi.fn(),
  updateGarmentStatus: vi.fn(),
  updateGarment: vi.fn(),
  recordGarmentReminder: vi.fn().mockResolvedValue({}),
  searchClients: vi.fn().mockResolvedValue([]),
  fetchGarmentPhotos: vi.fn().mockResolvedValue([]),
  orderTotal: (g: { items?: Array<{ price: number }> }) =>
    (g.items ?? []).reduce((s: number, i: { price: number }) => s + Number(i.price || 0), 0),
}));

vi.mock('../components/PhotoGallery', () => ({
  default: () => null,
}));

vi.mock('../lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

import { fetchStaleGarments, updateGarmentStatus, updateGarment, recordGarmentReminder } from '../services/api';
import { trackEvent } from '../lib/analytics';
import { getRecentMonthsOptions, getCurrentMonthLabel } from '../lib/reminders';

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
          deliverySource: 'quick_button',
          financeMode: 'current_month',
        },
      });
    });
  });

  it('sincroniza recordatorios con DB (lastRemindedAt) y llama recordGarmentReminder al recordar', async () => {
    const todayIso = `${daysAgoIso(0)}T12:00:00.000Z`;
    const threeDaysAgoIso = `${daysAgoIso(3)}T12:00:00.000Z`;
    (fetchStaleGarments as ReturnType<typeof vi.fn>).mockResolvedValue([
      { ...mockStale[2], lastRemindedAt: todayIso, reminderCount: 2 },
      { ...mockStale[1], lastRemindedAt: threeDaysAgoIso, reminderCount: 1 },
      { ...mockStale[0], lastRemindedAt: null, reminderCount: 0 },
    ]);

    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    expect(screen.getByText(/Recordado hoy ✓/)).toBeInTheDocument();
    expect(screen.getByText(/Avisado hace 3d/)).toBeInTheDocument();

    const remindLinks = screen.getAllByRole('link', { name: /Recordar/i });
    fireEvent.click(remindLinks[0]);
    expect(recordGarmentReminder).toHaveBeenCalled();
  });

  it('permite elegir este mes, mes anterior o fecha pactada (sin opción "Sin sumar a caja") y trackea su uso', async () => {
    const months = getRecentMonthsOptions(4);
    const currentMonth = getCurrentMonthLabel();
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    const triggers = screen.getAllByRole('button', { name: /Elegir fecha de cobro/i });
    fireEvent.click(triggers[0]);
    expect(trackEvent).toHaveBeenCalledWith('uncollected_delivery_menu_open', {
      feature: 'uncollected',
      metadata: { daysWaiting: 105, tier: 'critical' },
    });
    expect(screen.getByRole('menuitem', { name: new RegExp(`Este mes \\(${currentMonth}\\)`) })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: months[1].label })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /En su fecha pactada/i })).toBeInTheDocument();
    expect(screen.queryByText(/Sin sumar a caja/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: months[1].label }));
    await waitFor(() => {
      expect(updateGarmentStatus).toHaveBeenCalledWith('ord-99', 'entregado', { financeDate: months[1].financeDate });
      expect(trackEvent).toHaveBeenCalledWith('uncollected_mark_delivered', {
        feature: 'uncollected',
        metadata: {
          daysWaiting: 105,
          tier: 'critical',
          wasRemindedToday: false,
          deliverySource: 'month_menu',
          financeMode: 'past_month',
          monthsAgo: 2,
        },
      });
    });

    const nextTriggers = screen.getAllByRole('button', { name: /Elegir fecha de cobro/i });
    fireEvent.click(nextTriggers[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: /En su fecha pactada/i }));
    await waitFor(() => {
      expect(updateGarmentStatus).toHaveBeenCalledWith('ord-45', 'entregado', { financeDate: mockStale[1].deliveryDate });
      expect(trackEvent).toHaveBeenCalledWith('uncollected_mark_delivered', {
        feature: 'uncollected',
        metadata: {
          daysWaiting: 40,
          tier: 'urgent',
          wasRemindedToday: false,
          deliverySource: 'month_menu',
          financeMode: 'promised_date',
        },
      });
    });
  });

  it('permite deshacer "Ya retiró" desde el toast (Undo) y lo trackea', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    fireEvent.click(screen.getAllByRole('button', { name: /Ya retiró/i })[0]);
    await waitFor(() => expect(screen.queryByText('Silvia Castro')).not.toBeInTheDocument());

    const undoBtn = screen.getByRole('button', { name: 'Deshacer' });
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(updateGarmentStatus).toHaveBeenCalledWith('ord-99', 'listo');
      expect(screen.getByText('Silvia Castro')).toBeInTheDocument();
      expect(trackEvent).toHaveBeenCalledWith('uncollected_undo_delivered', {
        feature: 'uncollected',
        metadata: { count: 1 },
      });
    });
  });

  it('permite selección múltiple y entrega en lote con fecha pactada de cada orden', async () => {
    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Seleccionar varias/i }));
    const checkboxes = screen.getAllByRole('checkbox', { name: /Seleccionar orden/i });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);

    const select = screen.getByLabelText(/Fecha de cobro del lote/i);
    fireEvent.change(select, { target: { value: 'promised_date' } });

    fireEvent.click(screen.getByRole('button', { name: /Marcar entregadas \(2\)/i }));
    await waitFor(() => {
      expect(updateGarmentStatus).toHaveBeenCalledWith('ord-99', 'entregado', { financeDate: mockStale[2].deliveryDate });
      expect(updateGarmentStatus).toHaveBeenCalledWith('ord-45', 'entregado', { financeDate: mockStale[1].deliveryDate });
      expect(trackEvent).toHaveBeenCalledWith('uncollected_batch_deliver', {
        feature: 'uncollected',
        metadata: { count: 2, financeMode: 'promised_date' },
      });
      expect(screen.queryByText('Silvia Castro')).not.toBeInTheDocument();
      expect(screen.queryByText('Martín Gómez')).not.toBeInTheDocument();
    });
  });

  it('muestra descripción, ubicación, estado Pagado y permite editar inline', async () => {
    (updateGarment as ReturnType<typeof vi.fn>).mockResolvedValue({ ...mockStale[2] });
    (fetchStaleGarments as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        ...mockStale[2],
        location: 'Perchero A2',
        deposit: 32000,
        items: [{ id: 'i3', orderId: 'ord-99', garmentName: 'Tapado Negro', repairType: 'cierre', description: 'Cierre reforzado metálico', price: 32000 }],
      },
    ]);

    render(<ToastProvider><Uncollected /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Silvia Castro')).toBeInTheDocument());

    expect(screen.getByText(/Cierre reforzado metálico/)).toBeInTheDocument();
    expect(screen.getByText(/Perchero A2/)).toBeInTheDocument();
    expect(screen.getByText(/Pagado/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Editar orden/i }));
    await waitFor(() => expect(screen.getByText(/Editar Orden ORD-000099/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Guardar/i }));
    await waitFor(() => {
      expect(updateGarment).toHaveBeenCalledWith('ord-99', expect.objectContaining({ clientName: 'Silvia Castro' }));
    });
  });

  it('filtra usando la prop externalSearch', async () => {
    render(<ToastProvider><Uncollected externalSearch="ruedo" /></ToastProvider>);
    await waitFor(() => expect(screen.getByText('Martín Gómez')).toBeInTheDocument());
    expect(screen.queryByText('Lucía Fernández')).not.toBeInTheDocument();
    expect(screen.queryByText('Silvia Castro')).not.toBeInTheDocument();
  });
});
