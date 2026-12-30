import { useEffect, useState } from 'react';
import { fetchStaleGarments, recordGarmentReminder } from '../services/api';
import type { StaleGarment } from '../services/api';
import { BUSINESS } from '../config';
import { SkeletonCard } from './SkeletonLoader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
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
} from '../lib/reminders';
import { MessageCircle, ArrowRight } from 'lucide-react';

const MAX_PREVIEW = 5;

export default function StaleGarmentsWidget() {
  const [garments, setGarments] = useState<StaleGarment[]>([]);
  const [loading, setLoading] = useState(true);
  const [remindedMap, setRemindedMap] = useState<Record<string, string>>(() => getRemindedTodayMap());

  useEffect(() => {
    fetchStaleGarments()
      .then((data) => {
        setGarments(data);
        setRemindedMap(getRemindedTodayMap());
      })
      .catch(err => console.error('Error cargando prendas sin retirar:', err))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <SkeletonCard />;

  const formatDate = (dateStr: string) => {
    const clean = dateStr.slice(0, 10);
    const options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short' };
    return new Date(`${clean}T12:00:00`).toLocaleDateString('es-AR', options);
  };

  const enriched = garments
    .map(g => ({ garment: g, days: getDaysWaiting(g) }))
    .sort((a, b) => b.days - a.days);

  const over30 = enriched.filter(x => x.days >= 30).length;
  const over90 = enriched.filter(x => x.days >= 90).length;
  const preview = enriched.slice(0, MAX_PREVIEW);

  const handleRemind = (g: StaleGarment, days: number) => {
    const tier = getUrgencyTier(days);
    markOrderRemindedToday(g.id);
    setRemindedMap(getRemindedTodayMap());
    const nowIso = new Date().toISOString();
    setGarments((prev) =>
      prev.map((item) =>
        item.id === g.id
          ? { ...item, lastRemindedAt: nowIso, reminderCount: (item.reminderCount ?? 0) + 1 }
          : item
      )
    );
    Promise.resolve(recordGarmentReminder(g.id)).catch(() => {});
    trackEvent('stale_widget_whatsapp_click', {
      feature: 'dashboard',
      metadata: { daysWaiting: days, tier },
    });
  };

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <CardTitle className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Prendas Listas sin Retirar
          </CardTitle>
          {over30 > 0 && (
            <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[11px]">
              {over30} +30d
            </Badge>
          )}
          {over90 > 0 && (
            <Badge className="bg-red-100 text-red-700 border-red-300 text-[11px]">
              {over90} +90d
            </Badge>
          )}
        </div>
        {enriched.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              trackEvent('stale_widget_open_full', {
                feature: 'dashboard',
                metadata: { totalCount: enriched.length, over30, over90 },
              });
              window.location.hash = 'uncollected';
            }}
          >
            Ver listado ({enriched.length})
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {enriched.length === 0 ? (
          <p className="text-sm text-muted-foreground mt-0">No hay prendas pendientes de retiro.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {preview.map(({ garment: g, days }) => {
              const tier = getUrgencyTier(days);
              const itemNames = (g.items ?? []).map(i => i.garmentName).filter(Boolean).join(', ');
              const msg = BUSINESS.whatsappReminderMsg(g.clientName, itemNames || 'pedido', { daysWaiting: days });
              const linkProps = whatsappLinkProps(g.clientPhone, msg);
              const refDate = g.statusChangedAt ?? g.deliveryDate;
              const remindedToday = isRemindedToday(g, remindedMap);
              const daysSince = getDaysSinceLastReminder(g.lastRemindedAt);

              return (
                <div key={g.id} className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{g.clientName}</span>
                      {remindedToday ? (
                        <span className="inline-flex items-center rounded-full bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300 px-2 py-0.5 text-[10px] font-semibold">
                          Recordado hoy ✓
                        </span>
                      ) : daysSince !== null && daysSince > 0 ? (
                        <span className="inline-flex items-center rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-[10px] font-medium">
                          {daysSince === 1 ? 'Avisado ayer' : `Avisado hace ${daysSince}d`}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-muted-foreground">{itemNames || 'Sin detalle'}</div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge
                      variant="overdue"
                      className={cn(
                        'text-xs whitespace-nowrap',
                        tier === 'critical' && 'bg-red-100 text-red-700 border-red-300',
                        tier === 'urgent' && 'bg-amber-100 text-amber-800 border-amber-300'
                      )}
                    >
                      {days} dias — {formatDate(refDate)}
                    </Badge>
                    {linkProps.href ? (
                      <a
                        href={linkProps.href}
                        onClick={() => {
                          handleRemind(g, days);
                          linkProps.onClick?.();
                        }}
                        className={cn(buttonVariants({ variant: 'success', size: 'sm' }))}
                      >
                        <MessageCircle className="w-3 h-3" />
                        Avisar
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title="Teléfono inválido"
                        className={cn(buttonVariants({ variant: 'success', size: 'sm' }), 'opacity-50 cursor-not-allowed')}
                      >
                        <MessageCircle className="w-3 h-3" />
                        Avisar
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
