/**
 * Business Configuration System
 *
 * To add a new client, create a new entry in BUSINESS_REGISTRY below.
 * Set VITE_BUSINESS=<slug> in the client's .env file.
 * No other code changes are needed.
 */

// ─── Types ───────────────────────────────────────────────────────────────────

export interface BusinessSchedule {
  weekdays: string;
  saturdays: string;
}

export interface BusinessConfig {
  /** Internal slug used in API paths: /api/<slug>/* */
  slug: string;
  /** Display name, e.g. "Zenko" */
  name: string;
  /** Brand label shown in the sidebar/header */
  brandLabel: string;
  /** Brand suffix shown next to the label, e.g. ".arreglos" */
  brandSuffix: string;
  /** Owner / operator display name */
  ownerName: string;
  /** Greeting shown on the dashboard header */
  greeting: string;
  /** Subtitle shown below the greeting */
  subtitle: string;
  /** Currency symbol */
  currency: string;
  /** Business address (used in tickets) */
  address: string;
  /** WhatsApp contact number (digits only) */
  whatsappNumber: string;
  /** Opening hours */
  schedule: BusinessSchedule;
  /** Available repair / service types for the selector chips */
  repairTypes: string[];
  /** Order statuses with display labels and sort order */
  statuses: ReadonlyArray<{ key: string; label: string; order: number }>;
  /** Service type label (e.g. "arreglo", "masaje") — used in ticket/copy */
  serviceLabel: string;
  /** Description label for services (singular) */
  serviceDescription: string;
  /** Message sent via WhatsApp when an order is ready for pickup.
   *  opts.mode: 'long' (intro completa, cliente nuevo) | 'short' (cliente con 2+ entregas previas).
   *  Por defecto 'long' si no se especifica. */
  whatsappReadyMsg: (clientName: string, items: string[], opts?: { mode?: 'long' | 'short' }) => string;
  /** Message sent via WhatsApp as a reminder for uncollected orders */
  whatsappReminderMsg: (clientName: string, serviceName: string, opts?: { daysWaiting?: number }) => string;
  /** Ticket header title (usually the business name in uppercase) */
  ticketTitle: string;
  /** Ticket subtitle line (e.g. "Arreglos de Ropa") */
  ticketSubtitle: string;
  /** Fine print shown at the bottom of the ticket */
  ticketFooterLines: string[];
}

// ─── Zenko ───────────────────────────────────────────────────────────────────

const zencoConfig: BusinessConfig = {
  slug: 'zenco',
  name: 'Zenko',
  brandLabel: 'Zenko',
  brandSuffix: '.arg',
  ownerName: 'Ana & Ariel',
  greeting: 'Hola, Ana',
  subtitle: 'Aquí tienes el resumen de tu taller al día de hoy.',
  currency: '$',
  address: 'Independencia 243, Morón',
  whatsappNumber: '1165749397',
  schedule: {
    weekdays: '9:30 a 12:30 / 15:00 a 18:30',
    saturdays: '9:30 a 15:00',
  },
  repairTypes: ['dobladillo', 'cierre', 'entalle', 'tela', 'diseño'],
  statuses: [
    { key: 'recibido',   label: 'Recibido',   order: 2 },
    { key: 'en_proceso', label: 'En Proceso', order: 1 },
    { key: 'listo',      label: 'Listo',      order: 0 },
    { key: 'entregado',  label: 'Entregado',  order: 3 },
  ] as const,
  serviceLabel: 'arreglo',
  serviceDescription: 'Arreglos de Ropa',
  whatsappReadyMsg: (_clientName: string, items: string[], opts?: { mode?: 'long' | 'short' }) => {
    const mode = opts?.mode ?? 'long';
    const lines: string[] = [];

    if (mode === 'long') {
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
    lines.push(`📍 ${zencoConfig.address}`);
    lines.push(`🕒 Lun-Vie: ${zencoConfig.schedule.weekdays}`);
    lines.push(`🕒 Sáb: ${zencoConfig.schedule.saturdays}`);
    lines.push(``);
    lines.push(`👜 Recordá traer tu bolsa para retirar.`);
    lines.push(`📌 Pasados los 90 días sin retirar, si hubo actualización de precios se cobrará con el valor vigente.`);

    if (mode === 'long') {
      lines.push(``);
      lines.push(`¡Te esperamos!`);
    }

    return lines.join('\n');
  },
  whatsappReminderMsg: (_clientName: string, serviceName: string, opts?: { daysWaiting?: number }) => {
    const days = opts?.daysWaiting ?? 0;
    const over90 = days >= 90;
    const items = serviceName
      ? serviceName.split(',').map(s => s.trim()).filter(Boolean)
      : [];
    const lines: string[] = [];

    lines.push(`¡Hola! Te escribimos de *Zenko*, arreglos y confección de ropa.`);
    lines.push(``);

    const quoted = items.map(i => `*«${i}»*`);
    const suffix = over90 ? ' (lleva más de 90 días en el taller)' : '';
    if (quoted.length === 1) {
      lines.push(`🔔 Te recordamos que tu ${quoted[0]} sigue listo para retirar${suffix}.`);
    } else if (quoted.length > 1) {
      lines.push(`🔔 Te recordamos que tus prendas ${quoted.join(', ')} siguen listas para retirar${suffix}.`);
    } else {
      lines.push(`🔔 Te recordamos que tu pedido sigue listo para retirar${suffix}.`);
    }

    lines.push(``);
    lines.push(`📍 ${zencoConfig.address}`);
    lines.push(`🕒 Lun-Vie: ${zencoConfig.schedule.weekdays}`);
    lines.push(`🕒 Sáb: ${zencoConfig.schedule.saturdays}`);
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
  },
  ticketTitle: 'ZENKO',
  ticketSubtitle: 'Arreglos de Ropa',
  ticketFooterLines: [
    'Pasados los 90 dias sin retirar el local dispone de las prendas.',
    'Una vez finalizado el arreglo se avisara via',
    'mensaje de WhatsApp que esta listo para retirarse.',
  ],
};

// ─── MG Masajes (example second business) ────────────────────────────────────

const mgMasajesConfig: BusinessConfig = {
  slug: 'mg_masajes',
  name: 'MG Masajes',
  brandLabel: 'MG',
  brandSuffix: '.masajes',
  ownerName: 'María García',
  greeting: 'Hola, María',
  subtitle: 'Aquí tienes el resumen de tus turnos al día de hoy.',
  currency: '$',
  address: 'Av. Rivadavia 1234, CABA',
  whatsappNumber: '1100000000',
  schedule: {
    weekdays: '10:00 a 19:00',
    saturdays: '10:00 a 14:00',
  },
  repairTypes: ['relajante', 'deportivo', 'descontracturante', 'reflexología'],
  statuses: [
    { key: 'recibido',   label: 'Reservado',  order: 2 },
    { key: 'en_proceso', label: 'En Curso',   order: 1 },
    { key: 'listo',      label: 'Completado', order: 0 },
    { key: 'entregado',  label: 'Pagado',     order: 3 },
  ] as const,
  serviceLabel: 'turno',
  serviceDescription: 'Masajes y Bienestar',
  whatsappReadyMsg: (clientName: string, items: string[]) =>
    `Hola ${clientName} 👋\n` +
    `Te confirmamos tu turno de "${items[0] || 'masaje'}" en MG Masajes.\n\n` +
    `Horario: Lunes a viernes: ${mgMasajesConfig.schedule.weekdays} | Sáb: ${mgMasajesConfig.schedule.saturdays}\n\n` +
    `¡Te esperamos!`,
  whatsappReminderMsg: (clientName: string, serviceName: string) =>
    `Hola ${clientName}, te recordamos tu turno de "${serviceName}". ¡Te esperamos! 💆`,
  ticketTitle: 'MG MASAJES',
  ticketSubtitle: 'Masajes y Bienestar',
  ticketFooterLines: [
    'Agradecemos tu puntualidad.',
    'Cancelaciones con 24 hs de anticipación.',
  ],
};

// ─── Registry ─────────────────────────────────────────────────────────────────

const BUSINESS_REGISTRY: Record<string, BusinessConfig> = {
  zenco: zencoConfig,
  mg_masajes: mgMasajesConfig,
};

// ─── Loader ──────────────────────────────────────────────────────────────────

/**
 * Returns the active BusinessConfig.
 * Resolution order:
 *   1. VITE_BUSINESS env var  →  looks up the registry
 *   2. Falls back to "zenco"
 *
 * Throws if VITE_BUSINESS is set to an unknown slug, so misconfiguration
 * is caught at startup rather than silently producing broken behaviour.
 */
function loadBusinessConfig(): BusinessConfig {
  const slug = import.meta.env.VITE_BUSINESS as string | undefined;

  if (!slug) return zencoConfig; // default

  const config = BUSINESS_REGISTRY[slug];
  if (!config) {
    const known = Object.keys(BUSINESS_REGISTRY).join(', ');
    throw new Error(
      `[config] Unknown VITE_BUSINESS="${slug}". Known slugs: ${known}`
    );
  }

  return config;
}

// ─── Singleton export ────────────────────────────────────────────────────────

/**
 * The active business configuration. Import this anywhere you need
 * business-specific values.
 *
 * @example
 * import { BUSINESS } from '../config/business';
 * console.log(BUSINESS.name);         // "Zenko"
 * console.log(BUSINESS.slug);         // "zenco"
 */
export const BUSINESS: BusinessConfig = loadBusinessConfig();
