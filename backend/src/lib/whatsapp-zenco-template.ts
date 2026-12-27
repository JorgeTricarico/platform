/**
 * Template de mensaje WhatsApp "pedido listo" para Zenko.
 * Espejo del template del frontend (clients/zenko/src/config/business.ts).
 * Mantener ambos sincronizados.
 */

const SCHEDULE_WEEKDAYS = '9:30 a 12:30 / 15:00 a 18:30';
const SCHEDULE_SATURDAYS = '9:30 a 15:00';
const ADDRESS = 'Independencia 243, Morón';

export interface ReadyMsgOpts {
  /** 'long' incluye intro "Somos Zenko...". 'short' para clientes con 2+ entregas previas. */
  mode: 'long' | 'short';
}

export interface ReminderMsgOpts {
  daysWaiting?: number;
}

export function buildZencoReadyMsg(items: string[], opts: ReadyMsgOpts): string {
  const lines: string[] = [];

  if (opts.mode === 'long') {
    lines.push(`¡Hola! Te escribimos de *Zenko*, arreglos y confección de ropa.`);
    lines.push(``);
  } else {
    lines.push(`¡Hola! ✨`);
  }

  const quoted = items.map(i => `*«${i}»*`);
  if (quoted.length === 1) {
    lines.push(`✨ Ya está listo tu ${quoted[0]}`);
  } else if (quoted.length > 1) {
    lines.push(`✨ Ya están listos: ${quoted.join(', ')}`);
  } else {
    lines.push(`✨ Tu pedido ya está listo`);
  }

  lines.push(``);
  lines.push(`📍 ${ADDRESS}`);
  lines.push(`🕒 Lun-Vie: ${SCHEDULE_WEEKDAYS}`);
  lines.push(`🕒 Sáb: ${SCHEDULE_SATURDAYS}`);
  lines.push(``);
  lines.push(`👜 Recordá traer tu bolsa para retirar.`);
  lines.push(`📌 Pasados los 90 días sin retirar, si hubo actualización de precios se cobrará con el valor vigente.`);

  if (opts.mode === 'long') {
    lines.push(``);
    lines.push(`¡Te esperamos!`);
  }

  return lines.join('\n');
}

export function buildZencoReminderMsg(items: string[], opts: ReminderMsgOpts = {}): string {
  const days = opts.daysWaiting ?? 0;
  const over90 = days >= 90;
  const lines: string[] = [];

  lines.push(`¡Hola! Te escribimos de *Zenko*, arreglos y confección de ropa.`);
  lines.push(``);

  const quoted = items.filter(Boolean).map(i => `*«${i}»*`);
  const suffix = over90 ? ' (lleva más de 90 días en el taller)' : '';
  if (quoted.length === 1) {
    lines.push(`🔔 Te recordamos que tu ${quoted[0]} sigue listo para retirar${suffix}.`);
  } else if (quoted.length > 1) {
    lines.push(`🔔 Te recordamos que tus prendas ${quoted.join(', ')} siguen listas para retirar${suffix}.`);
  } else {
    lines.push(`🔔 Te recordamos que tu pedido sigue listo para retirar${suffix}.`);
  }

  lines.push(``);
  lines.push(`📍 ${ADDRESS}`);
  lines.push(`🕒 Lun-Vie: ${SCHEDULE_WEEKDAYS}`);
  lines.push(`🕒 Sáb: ${SCHEDULE_SATURDAYS}`);
  lines.push(``);
  lines.push(`👜 Recordá traer tu bolsa para retirar.`);
  if (over90) {
    lines.push(`📌 Como pasaron más de 90 días sin retirar, si hubo actualización de precios se cobrará con el valor vigente.`);
  } else {
    lines.push(`📌 Pasados los 90 días sin retirar, si hubo actualización de precios se cobrará con el valor vigente.`);
  }
  lines.push(``);
  lines.push(`¡Te esperamos!`);

  return lines.join('\n');
}
