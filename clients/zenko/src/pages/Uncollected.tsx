import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchStaleGarments, updateGarmentStatus, orderTotal, type StaleGarment } from '../services/api';
import { BUSINESS } from '../config';
import { useToast } from '../components/ToastContext';
import { SkeletonLoader } from '../components/SkeletonLoader';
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
} from '../lib/reminders';
import { Clock, Search, MessageCircle, CheckCheck, Smartphone, AlertTriangle } from 'lucide-react';

type MinDaysFilter = 7 | 15 | 30 | 90;

const FILTERS: Array<{ days: MinDaysFilter; label: string; short: string }> = [
  { days: 7, label: 'Todos (+7d)', short: '+7 días' },
  { days: 15, label: '+15 días', short: '+15 días' },
  { days: 30, label: '+1 mes (30d)', short: '+30 días' },
  { days: 90, label: '+90 días', short: '+90 días' },
];

export default function Uncollected() {
  const toast = useToast();
  const [garments, setGarments] = useState<StaleGarment[]>([]);
  const [loading, setLoading] = useState(true);
  const [minDays, setMinDays] = useState<MinDaysFilter>(7);
  const [search, setSearch] = useState('');
  const [hideRemindedToday, setHideRemindedToday] = useState(false);
  const [remindedMap, setRemindedMap] = useState<Record<string, string>>(() => getRemindedTodayMap());
  const [deliveringId, setDeliveringId] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    fetchStaleGarments()
      .then((data) => {
        setGarments(data);
        setRemindedMap(getRemindedTodayMap());
      })
      .catch(() => {
        toast.error('Error al cargar prendas sin retirar');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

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
      if (hideRemindedToday && remindedMap[g.id]) return false;
      if (!q) return true;
      const ordStr = `ord-${String(g.orderNumber).padStart(6, '0')}`;
      const itemsStr = (g.items ?? []).map((i) => `${i.garmentName} ${i.repairType}`).join(' ').toLowerCase();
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

  const handleMarkDelivered = async (
    g: StaleGarment,
    daysWaiting: number,
    wasRemindedToday: boolean
  ) => {
    setDeliveringId(g.id);
    try {
      await updateGarmentStatus(g.id, 'entregado');
      setGarments((prev) => prev.filter((item) => item.id !== g.id));
      toast.success(`ORD-${String(g.orderNumber).padStart(6, '0')} marcado como entregado`);
      trackEvent('uncollected_mark_delivered', {
        feature: 'uncollected',
        metadata: {
          daysWaiting,
          tier: getUrgencyTier(daysWaiting),
          wasRemindedToday,
        },
      });
    } catch {
      toast.error('No se pudo actualizar el estado');
    } finally {
      setDeliveringId(null);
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

      {/* Buscador + ocultar recordados */}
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
        </div>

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
                const itemNames = (g.items ?? []).map((i) => i.garmentName).filter(Boolean).join(', ');
                const itemDetails = (g.items ?? [])
                  .map((i) => (i.repairType ? `${i.garmentName} (${i.repairType})` : i.garmentName))
                  .join(', ');
                const total = orderTotal(g);
                const remaining = Math.max(0, total - Number(g.deposit || 0));
                const remindedToday = Boolean(remindedMap[g.id]);
                const msg = BUSINESS.whatsappReminderMsg(g.clientName, itemNames || 'pedido', { daysWaiting });
                const linkProps = whatsappLinkProps(g.clientPhone, msg);
                const refDate = (g.statusChangedAt ?? g.deliveryDate).slice(0, 10);
                const formattedRefDate = /^\d{4}-\d{2}-\d{2}$/.test(refDate)
                  ? new Date(`${refDate}T12:00:00`).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })
                  : '-';

                return (
                  <div
                    key={g.id}
                    className={cn(
                      'p-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-4',
                      tier === 'critical' && 'bg-red-50/40 dark:bg-red-950/15'
                    )}
                  >
                    {/* Info principal */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono font-semibold text-muted-foreground">
                          ORD-{String(g.orderNumber).padStart(6, '0')}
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
                        {remindedToday && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300 px-2 py-0.5 text-[11px] font-semibold">
                            Recordado hoy ✓
                          </span>
                        )}
                      </div>

                      <div className="font-bold text-sm sm:text-base text-foreground truncate">
                        {g.clientName}
                      </div>

                      <div className="text-sm text-foreground/90">
                        {itemDetails || 'Sin detalle de prenda'}
                      </div>

                      <div className="flex items-center gap-3 flex-wrap text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Smartphone className="w-3 h-3" />
                          {g.clientPhone || 'Sin teléfono'}
                        </span>
                        <span>Listo/entrega: {formattedRefDate}</span>
                        {remaining > 0 && (
                          <span className="font-semibold text-foreground">
                            Resta ${remaining.toLocaleString('es-AR')}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Acciones */}
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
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
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
