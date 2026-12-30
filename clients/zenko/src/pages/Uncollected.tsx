import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchStaleGarments,
  updateGarmentStatus,
  updateGarment,
  recordGarmentReminder,
  orderTotal,
  type StaleGarment,
  type UpdateGarmentStatusOptions,
} from '../services/api';
import { BUSINESS } from '../config';
import { useToast } from '../components/ToastContext';
import { SkeletonLoader } from '../components/SkeletonLoader';
import GarmentModal, {
  EMPTY_FORM,
  garmentToFormState,
  buildUpdateGarmentPayload,
  type GarmentFormState,
} from '../components/GarmentModal';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { whatsappLinkProps } from '../lib/phone';
import { trackEvent } from '../lib/analytics';
import {
  getDaysWaiting,
  getUrgencyTier,
  getRemindedTodayMap,
  markOrderRemindedToday,
  isRemindedToday,
  getDaysSinceLastReminder,
  getRecentMonthsOptions,
  getCurrentMonthLabel,
} from '../lib/reminders';
import {
  Clock,
  Search,
  MessageCircle,
  CheckCheck,
  Smartphone,
  AlertTriangle,
  ChevronDown,
  MapPin,
  Pencil,
  Calendar,
  CalendarCheck,
  ListChecks,
} from 'lucide-react';

type MinDaysFilter = 7 | 15 | 30 | 90;
type DeliverySource = 'quick_button' | 'month_menu' | 'batch';
type FinanceMode = 'current_month' | 'past_month' | 'promised_date';

const FILTERS: Array<{ days: MinDaysFilter; label: string; short: string }> = [
  { days: 7, label: 'Todos (+7d)', short: '+7 días' },
  { days: 15, label: '+15 días', short: '+15 días' },
  { days: 30, label: '+1 mes (30d)', short: '+30 días' },
  { days: 90, label: '+90 días', short: '+90 días' },
];

interface UncollectedProps {
  externalSearch?: string;
}

function emitStaleUpdated(count: number) {
  window.dispatchEvent(new CustomEvent('zenko:stale-updated', { detail: { count } }));
}

function formatOrd(orderNumber: number): string {
  return `ORD-${String(orderNumber).padStart(6, '0')}`;
}

export default function Uncollected({ externalSearch = '' }: UncollectedProps) {
  const toast = useToast();
  const [garments, setGarments] = useState<StaleGarment[]>([]);
  const [loading, setLoading] = useState(true);
  const [minDays, setMinDays] = useState<MinDaysFilter>(7);
  const [search, setSearch] = useState(externalSearch);
  const [hideRemindedToday, setHideRemindedToday] = useState(false);
  const [remindedMap, setRemindedMap] = useState<Record<string, string>>(() => getRemindedTodayMap());
  const [deliveringId, setDeliveringId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Batch selection mode
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchOption, setBatchOption] = useState<string>('current_month');
  const [batchRunning, setBatchRunning] = useState(false);

  // Inline edit modal
  const [editTarget, setEditTarget] = useState<StaleGarment | null>(null);
  const [editForm, setEditForm] = useState<GarmentFormState>({ ...EMPTY_FORM });

  const currentMonthLabel = useMemo(() => getCurrentMonthLabel(), []);
  const monthOptions = useMemo(() => getRecentMonthsOptions(4), []);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearch(externalSearch);
  }, [externalSearch]);

  const load = () => {
    setLoading(true);
    fetchStaleGarments()
      .then((data) => {
        setGarments(data);
        setRemindedMap(getRemindedTodayMap());
        emitStaleUpdated(data.length);
      })
      .catch(() => {
        toast.error('Error al cargar prendas sin retirar');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  // Close split-button popover on outside click or Escape
  useEffect(() => {
    if (!openMenuId) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuId]);

  const enriched = useMemo(() => {
    return garments
      .map((g) => ({
        garment: g,
        daysWaiting: getDaysWaiting(g),
      }))
      .sort((a, b) => b.daysWaiting - a.daysWaiting);
  }, [garments]);

  const counts = useMemo(() => {
    return {
      7: enriched.length,
      15: enriched.filter((x) => x.daysWaiting >= 15).length,
      30: enriched.filter((x) => x.daysWaiting >= 30).length,
      90: enriched.filter((x) => x.daysWaiting >= 90).length,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ garment: g, daysWaiting }) => {
      if (daysWaiting < minDays) return false;
      if (hideRemindedToday && isRemindedToday(g, remindedMap)) return false;
      if (!q) return true;
      const ordStr = formatOrd(g.orderNumber).toLowerCase();
      const itemsStr = (g.items ?? [])
        .map((i) => `${i.garmentName} ${i.repairType} ${i.description || ''}`)
        .join(' ')
        .toLowerCase();
      return (
        g.clientName.toLowerCase().includes(q) ||
        g.clientPhone.toLowerCase().includes(q) ||
        ordStr.includes(q) ||
        String(g.orderNumber).includes(q) ||
        itemsStr.includes(q)
      );
    });
  }, [enriched, minDays, hideRemindedToday, remindedMap, search]);

  const filteredLengthRef = useRef(0);
  filteredLengthRef.current = filtered.length;

  useEffect(() => {
    if (search.trim().length < 2) return;
    const timer = setTimeout(() => {
      trackEvent('uncollected_search_used', {
        feature: 'uncollected',
        metadata: { resultsCount: filteredLengthRef.current },
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [search]);

  const handleMarkReminded = (
    orderId: string,
    daysWaiting: number,
    isResend: boolean,
    hasRemainingBalance: boolean
  ) => {
    markOrderRemindedToday(orderId);
    setRemindedMap(getRemindedTodayMap());
    const nowIso = new Date().toISOString();
    setGarments((prev) =>
      prev.map((item) =>
        item.id === orderId
          ? { ...item, lastRemindedAt: nowIso, reminderCount: (item.reminderCount ?? 0) + 1 }
          : item
      )
    );
    Promise.resolve(recordGarmentReminder(orderId)).catch(() => {});
    trackEvent('reminder_whatsapp_click', {
      feature: 'uncollected',
      metadata: {
        daysWaiting,
        tier: getUrgencyTier(daysWaiting),
        isResend,
        hasRemainingBalance,
      },
    });
  };

  const handleUndoDelivered = async (restored: StaleGarment[]) => {
    try {
      await Promise.all(restored.map((item) => updateGarmentStatus(item.id, 'listo')));
      trackEvent('uncollected_undo_delivered', {
        feature: 'uncollected',
        metadata: { count: restored.length },
      });
      setGarments((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const next = [...prev, ...restored.filter((r) => !existingIds.has(r.id))];
        emitStaleUpdated(next.length);
        return next;
      });
      toast.info(
        restored.length === 1
          ? `${formatOrd(restored[0].orderNumber)} volvió a Sin Retirar`
          : `${restored.length} órdenes volvieron a Sin Retirar`
      );
    } catch {
      toast.error('No se pudo deshacer la entrega');
    }
  };

  const handleMarkDelivered = async (
    g: StaleGarment,
    daysWaiting: number,
    wasRemindedToday: boolean,
    options?: UpdateGarmentStatusOptions,
    labelSuffix?: string,
    deliverySource: DeliverySource = 'quick_button',
    financeMode: FinanceMode = 'current_month',
    monthsAgo?: number
  ) => {
    setOpenMenuId(null);
    setDeliveringId(g.id);
    try {
      if (options && (options.skipFinance !== undefined || options.financeDate)) {
        await updateGarmentStatus(g.id, 'entregado', options);
      } else {
        await updateGarmentStatus(g.id, 'entregado');
      }
      setGarments((prev) => {
        const next = prev.filter((item) => item.id !== g.id);
        emitStaleUpdated(next.length);
        return next;
      });
      setSelectedIds((prev) => {
        if (!prev.has(g.id)) return prev;
        const next = new Set(prev);
        next.delete(g.id);
        return next;
      });
      const suffix = labelSuffix ? ` (${labelSuffix})` : '';
      toast.success(`${formatOrd(g.orderNumber)} marcado como entregado${suffix}`, {
        duration: 8000,
        action: {
          label: 'Deshacer',
          onClick: () => {
            void handleUndoDelivered([g]);
          },
        },
      });
      trackEvent('uncollected_mark_delivered', {
        feature: 'uncollected',
        metadata: {
          daysWaiting,
          tier: getUrgencyTier(daysWaiting),
          wasRemindedToday,
          deliverySource,
          financeMode,
          ...(monthsAgo !== undefined ? { monthsAgo } : {}),
        },
      });
    } catch {
      toast.error('No se pudo actualizar el estado');
    } finally {
      setDeliveringId(null);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchDeliver = async () => {
    if (selectedIds.size === 0) return;
    setBatchRunning(true);
    const targets = enriched.filter((x) => selectedIds.has(x.garment.id));
    const financeMode: FinanceMode =
      batchOption === 'promised_date'
        ? 'promised_date'
        : batchOption === 'current_month'
          ? 'current_month'
          : 'past_month';

    const results = await Promise.allSettled(
      targets.map(({ garment: g }) => {
        if (batchOption === 'promised_date') {
          const promised = (g.deliveryDate ?? '').slice(0, 10);
          return /^\d{4}-\d{2}-\d{2}$/.test(promised)
            ? updateGarmentStatus(g.id, 'entregado', { financeDate: promised })
            : updateGarmentStatus(g.id, 'entregado');
        }
        if (batchOption === 'current_month') {
          return updateGarmentStatus(g.id, 'entregado');
        }
        return updateGarmentStatus(g.id, 'entregado', { financeDate: batchOption });
      })
    );

    const succeeded: StaleGarment[] = [];
    let failedCount = 0;
    results.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        succeeded.push(targets[idx].garment);
      } else {
        failedCount++;
      }
    });

    if (succeeded.length > 0) {
      const deliveredSet = new Set(succeeded.map((g) => g.id));
      setGarments((prev) => {
        const next = prev.filter((item) => !deliveredSet.has(item.id));
        emitStaleUpdated(next.length);
        return next;
      });
      trackEvent('uncollected_batch_deliver', {
        feature: 'uncollected',
        metadata: {
          count: succeeded.length,
          financeMode,
        },
      });
      const monthLabel = monthOptions.find((m) => m.financeDate === batchOption)?.shortLabel;
      const modeText =
        batchOption === 'promised_date'
          ? ' (cobro: fecha pactada)'
          : monthLabel
            ? ` (cobro: ${monthLabel})`
            : ` (cobro: ${currentMonthLabel})`;
      toast.success(
        `${succeeded.length} orden${succeeded.length === 1 ? '' : 'es'} marcada${succeeded.length === 1 ? '' : 's'} como entregada${succeeded.length === 1 ? '' : 's'}${modeText}`,
        {
          duration: 8000,
          action: {
            label: 'Deshacer',
            onClick: () => {
              void handleUndoDelivered(succeeded);
            },
          },
        }
      );
    }

    if (failedCount > 0) {
      toast.error(`No se pudieron actualizar ${failedCount} órdenes`);
    }

    setSelectedIds(new Set());
    setSelectionMode(false);
    setBatchRunning(false);
  };

  const openEdit = (g: StaleGarment) => {
    trackEvent('order_edit_open', { feature: 'uncollected' });
    setEditTarget(g);
    setEditForm(garmentToFormState(g));
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (!editForm.clientName.trim() || !editForm.clientPhone.trim()) {
      toast.error('El nombre y teléfono del cliente son obligatorios');
      return;
    }
    try {
      const payload = buildUpdateGarmentPayload(editForm);
      const updated = await updateGarment(editTarget.id, payload);
      toast.success('Orden actualizada correctamente');
      setEditTarget(null);
      if (updated && updated.status && updated.status !== 'listo') {
        setGarments((prev) => {
          const next = prev.filter((item) => item.id !== editTarget.id);
          emitStaleUpdated(next.length);
          return next;
        });
      } else {
        load();
      }
    } catch {
      toast.error('Error al actualizar la orden');
    }
  };

  if (loading && garments.length === 0) return <SkeletonLoader rows={5} />;

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <Clock className="w-6 h-6 text-primary" />
            Sin Retirar
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Prendas listas esperando retiro. Enviá recordatorios por WhatsApp o marcá las ya retiradas.
          </p>
        </div>
        {counts[90] > 0 && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/40 dark:border-red-900 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 self-start sm:self-auto">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {counts[90]} prenda{counts[90] === 1 ? '' : 's'} con +90 días (aplica actualización de precios)
          </div>
        )}
      </div>

      {/* Filtros por antigüedad (tarjetas clicables) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {FILTERS.map((f) => {
          const isActive = minDays === f.days;
          const isCritical = f.days === 90;
          const isUrgent = f.days === 30;
          return (
            <button
              key={f.days}
              type="button"
              onClick={() => {
                setMinDays(f.days);
                trackEvent('uncollected_filter_click', {
                  feature: 'uncollected',
                  metadata: { minDays: f.days, count: counts[f.days] },
                });
              }}
              className={cn(
                'text-left rounded-xl border p-4 transition-all cursor-pointer',
                isActive
                  ? isCritical
                    ? 'border-red-500 bg-red-50 dark:bg-red-950/40 ring-2 ring-red-500/20'
                    : isUrgent
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 ring-2 ring-amber-500/20'
                      : 'border-primary bg-primary/5 ring-2 ring-primary/20'
                  : 'border-border bg-card hover:border-foreground/30'
              )}
            >
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {f.label}
              </div>
              <div
                className={cn(
                  'text-2xl font-bold mt-1',
                  isCritical && counts[90] > 0 && 'text-red-600 dark:text-red-400',
                  isUrgent && counts[30] > 0 && 'text-amber-600 dark:text-amber-400'
                )}
              >
                {counts[f.days]}
              </div>
            </button>
          );
        })}
      </div>

      {/* Buscador + ocultar recordados + selección múltiple */}
      <Card>
        <div className="flex flex-col sm:flex-row gap-3 p-4 border-b border-border items-stretch sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              type="text"
              placeholder="Buscar por cliente, prenda o nro orden..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <label className="inline-flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={hideRemindedToday}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setHideRemindedToday(enabled);
                  trackEvent('uncollected_hide_reminded_toggle', {
                    feature: 'uncollected',
                    metadata: { enabled },
                  });
                }}
                className="rounded border-border accent-primary h-4 w-4"
              />
              Ocultar recordados hoy
            </label>
            {filtered.length > 0 && (
              <Button
                type="button"
                variant={selectionMode ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => {
                  setSelectionMode((prev) => !prev);
                  setSelectedIds(new Set());
                }}
              >
                <ListChecks className="w-4 h-4" />
                {selectionMode ? 'Salir de selección' : 'Seleccionar varias'}
              </Button>
            )}
          </div>
        </div>

        {/* Barra de acción en lote */}
        {selectionMode && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 px-4 py-3 bg-muted/60 border-b border-border">
            <div className="text-sm font-medium">
              {selectedIds.size} seleccionada{selectedIds.size === 1 ? '' : 's'}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Fecha de cobro del lote"
                value={batchOption}
                onChange={(e) => setBatchOption(e.target.value)}
                className="h-9 rounded-md border border-border bg-card px-2.5 text-sm text-foreground"
              >
                <option value="current_month">Cobro: Este mes ({currentMonthLabel})</option>
                {monthOptions.map((m) => (
                  <option key={m.key} value={m.financeDate}>
                    Cobro: {m.label}
                  </option>
                ))}
                <option value="promised_date">Cobro: Fecha pactada de cada orden</option>
              </select>
              <Button
                type="button"
                size="sm"
                disabled={selectedIds.size === 0 || batchRunning}
                onClick={handleBatchDeliver}
              >
                <CheckCheck className="w-4 h-4" />
                Marcar entregadas ({selectedIds.size})
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelectionMode(false);
                  setSelectedIds(new Set());
                }}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center text-muted-foreground text-sm">
              {garments.length === 0
                ? '¡Todo al día! No hay prendas listas pendientes de retiro.'
                : 'No hay prendas que coincidan con los filtros elegidos.'}
            </div>
          ) : (
            <div className="divide-y divide-border">
              {filtered.map(({ garment: g, daysWaiting }) => {
                const tier = getUrgencyTier(daysWaiting);
                const ordLabel = formatOrd(g.orderNumber);
                const itemNames = (g.items ?? []).map((i) => i.garmentName).filter(Boolean).join(', ');
                const itemDetails = (g.items ?? [])
                  .map((i) => (i.repairType ? `${i.garmentName} (${i.repairType})` : i.garmentName))
                  .join(', ');
                const descriptions = (g.items ?? [])
                  .map((i) => (i.description ?? '').trim())
                  .filter(Boolean)
                  .join(' · ');
                const total = orderTotal(g);
                const deposit = Number(g.deposit || 0);
                const remaining = Math.max(0, total - deposit);
                const remindedToday = isRemindedToday(g, remindedMap);
                const daysSinceReminder = getDaysSinceLastReminder(g.lastRemindedAt);
                const reminderCount = g.reminderCount ?? 0;
                const msg = BUSINESS.whatsappReminderMsg(g.clientName, itemNames || 'pedido', { daysWaiting });
                const linkProps = whatsappLinkProps(g.clientPhone, msg);
                const refDate = (g.statusChangedAt ?? g.deliveryDate).slice(0, 10);
                const formattedRefDate = /^\d{4}-\d{2}-\d{2}$/.test(refDate)
                  ? new Date(`${refDate}T12:00:00`).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })
                  : '-';
                const promisedDateIso = (g.deliveryDate ?? '').slice(0, 10);
                const hasValidPromisedDate = /^\d{4}-\d{2}-\d{2}$/.test(promisedDateIso);
                const formattedPromisedDate = hasValidPromisedDate
                  ? new Date(`${promisedDateIso}T12:00:00`).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })
                  : '-';
                const isMenuOpen = openMenuId === g.id;
                const isSelected = selectedIds.has(g.id);

                return (
                  <div
                    key={g.id}
                    className={cn(
                      'p-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-4',
                      tier === 'critical' && 'bg-red-50/40 dark:bg-red-950/15',
                      isSelected && 'bg-primary/5'
                    )}
                  >
                    {selectionMode && (
                      <div className="shrink-0 flex items-center">
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar orden ${ordLabel}`}
                          checked={isSelected}
                          onChange={() => toggleSelect(g.id)}
                          className="h-4 w-4 rounded border-border accent-primary cursor-pointer"
                        />
                      </div>
                    )}

                    {/* Info principal */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono font-semibold text-muted-foreground">
                          {ordLabel}
                        </span>
                        <Badge
                          variant={tier === 'critical' ? 'overdue' : tier === 'urgent' ? 'listo' : 'secondary'}
                          className={cn(
                            'text-xs whitespace-nowrap',
                            tier === 'critical' && 'bg-red-100 text-red-700 border-red-300 dark:bg-red-950 dark:text-red-300 dark:border-red-800',
                            tier === 'urgent' && 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'
                          )}
                        >
                          {daysWaiting} días{tier === 'critical' ? ' · +90d' : ''}
                        </Badge>
                        {remindedToday ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300 px-2 py-0.5 text-[11px] font-semibold">
                            Recordado hoy ✓{reminderCount > 1 ? ` · x${reminderCount}` : ''}
                          </span>
                        ) : daysSinceReminder !== null && daysSinceReminder > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-[11px] font-medium">
                            {daysSinceReminder === 1 ? 'Avisado ayer' : `Avisado hace ${daysSinceReminder}d`}
                            {reminderCount > 1 ? ` · x${reminderCount}` : ''}
                          </span>
                        ) : null}
                      </div>

                      <div className="font-bold text-sm sm:text-base text-foreground truncate">
                        {g.clientName}
                      </div>

                      <div className="text-sm text-foreground/90">
                        {itemDetails || 'Sin detalle de prenda'}
                      </div>

                      {descriptions && (
                        <div className="text-xs text-muted-foreground italic line-clamp-2">
                          {descriptions}
                        </div>
                      )}

                      <div className="flex items-center gap-3 flex-wrap text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Smartphone className="w-3 h-3" />
                          {g.clientPhone || 'Sin teléfono'}
                        </span>
                        {g.location && (
                          <span className="inline-flex items-center gap-1 text-foreground/80">
                            <MapPin className="w-3 h-3" />
                            {g.location}
                          </span>
                        )}
                        <span>Listo/entrega: {formattedRefDate}</span>
                        {remaining > 0 ? (
                          <span className="font-semibold text-foreground">
                            Resta ${remaining.toLocaleString('es-AR')}
                            {deposit > 0 && (
                              <span className="font-normal text-muted-foreground ml-1">
                                (Total ${total.toLocaleString('es-AR')} · Seña ${deposit.toLocaleString('es-AR')})
                              </span>
                            )}
                          </span>
                        ) : total > 0 ? (
                          <span className="inline-flex items-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 px-2 py-0.5 text-[11px] font-semibold">
                            Pagado (${total.toLocaleString('es-AR')})
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Acciones */}
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Editar orden ${ordLabel}`}
                        onClick={() => openEdit(g)}
                        className="px-2"
                        title="Editar orden"
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>

                      {linkProps.href ? (
                        <a
                          href={linkProps.href}
                          onClick={() => {
                            handleMarkReminded(g.id, daysWaiting, remindedToday, remaining > 0);
                            linkProps.onClick?.();
                          }}
                          className={cn(buttonVariants({ variant: 'success', size: 'sm' }), 'no-underline flex-1 md:flex-none')}
                        >
                          <MessageCircle className="w-4 h-4" />
                          {remindedToday ? 'Reenviar' : 'Recordar'}
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled
                          title="Teléfono inválido"
                          className={cn(buttonVariants({ variant: 'success', size: 'sm' }), 'opacity-50 cursor-not-allowed flex-1 md:flex-none')}
                        >
                          <MessageCircle className="w-4 h-4" />
                          Recordar
                        </button>
                      )}

                      {remaining > 0 ? (
                        <div
                          ref={isMenuOpen ? menuContainerRef : undefined}
                          className="relative inline-flex rounded-lg flex-1 md:flex-none"
                        >
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={deliveringId === g.id}
                            onClick={() => handleMarkDelivered(g, daysWaiting, remindedToday)}
                            className="rounded-r-none border-r-0 flex-1 md:flex-none"
                          >
                            <CheckCheck className="w-4 h-4" />
                            Ya retiró
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Elegir fecha de cobro para ${ordLabel}`}
                            disabled={deliveringId === g.id}
                            onClick={() => {
                              if (!isMenuOpen) {
                                trackEvent('uncollected_delivery_menu_open', {
                                  feature: 'uncollected',
                                  metadata: { daysWaiting, tier },
                                });
                              }
                              setOpenMenuId((prev) => (prev === g.id ? null : g.id));
                            }}
                            className="rounded-l-none px-2"
                            title="Elegir en qué mes entró el cobro"
                          >
                            <ChevronDown className="w-4 h-4" />
                          </Button>

                          {isMenuOpen && (
                            <div
                              role="menu"
                              className="absolute right-0 top-full mt-1.5 z-30 w-60 rounded-xl border border-border bg-card shadow-lg p-1.5 text-sm"
                            >
                              <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                                <Calendar className="w-3 h-3" />
                                ¿En qué mes entró el cobro?
                              </div>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() =>
                                  handleMarkDelivered(
                                    g,
                                    daysWaiting,
                                    remindedToday,
                                    undefined,
                                    currentMonthLabel,
                                    'month_menu',
                                    'current_month',
                                    0
                                  )
                                }
                                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-muted font-semibold flex items-center justify-between cursor-pointer"
                              >
                                <span>Este mes ({currentMonthLabel})</span>
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                                  Actual
                                </span>
                              </button>
                              <div className="grid grid-cols-2 gap-1 px-1 py-1.5">
                                {monthOptions.map((m) => (
                                  <button
                                    key={m.key}
                                    type="button"
                                    role="menuitem"
                                    onClick={() =>
                                      handleMarkDelivered(
                                        g,
                                        daysWaiting,
                                        remindedToday,
                                        { financeDate: m.financeDate },
                                        m.shortLabel,
                                        'month_menu',
                                        'past_month',
                                        m.monthsAgo
                                      )
                                    }
                                    className="text-left px-2 py-1.5 rounded-lg border border-border hover:border-primary hover:bg-primary/5 text-xs font-medium transition-colors cursor-pointer"
                                  >
                                    {m.label}
                                  </button>
                                ))}
                              </div>
                              {hasValidPromisedDate && (
                                <>
                                  <div className="my-1 border-t border-border" />
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() =>
                                      handleMarkDelivered(
                                        g,
                                        daysWaiting,
                                        remindedToday,
                                        { financeDate: promisedDateIso },
                                        `fecha pactada ${formattedPromisedDate}`,
                                        'month_menu',
                                        'promised_date'
                                      )
                                    }
                                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <CalendarCheck className="w-3.5 h-3.5 shrink-0" />
                                    En su fecha pactada ({formattedPromisedDate})
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={deliveringId === g.id}
                          onClick={() => handleMarkDelivered(g, daysWaiting, remindedToday)}
                          className="flex-1 md:flex-none"
                        >
                          <CheckCheck className="w-4 h-4" />
                          Ya retiró
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {editTarget && (
        <GarmentModal
          title={`Editar Orden ${formatOrd(editTarget.orderNumber)}`}
          form={editForm}
          setForm={setEditForm}
          onSubmit={handleEditSubmit}
          onClose={() => setEditTarget(null)}
          showStatus={true}
          garmentId={editTarget.id}
        />
      )}
    </div>
  );
}
