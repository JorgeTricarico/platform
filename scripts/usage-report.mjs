import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, 'backend', '.env');
const backupsDir = path.join(rootDir, 'backups');

const KNOWN_ZENKO_FEATURES = [
  'dashboard',
  'garments',
  'garment_status',
  'finances',
  'clients',
  'notifications',
  'qr_scanner',
  'garment_photos',
  'chat_ai',
  'public_status',
  'uncollected',
];

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const raw = readFileSync(envPath, 'utf8');
  const match = raw.match(/^DATABASE_URL=['"]?([^'"\r\n]+)['"]?/m);
  if (!match) throw new Error('No se encontro DATABASE_URL en backend/.env ni en el entorno.');
  return match[1];
}

function parseDaysArg() {
  const arg = process.argv.find((a) => a.startsWith('--days='));
  if (!arg) return 30;
  const n = Number(arg.split('=')[1]);
  return Number.isFinite(n) && n >= 1 && n <= 365 ? Math.round(n) : 30;
}

function pct(part, total) {
  if (!total) return '0.0%';
  return `${((Number(part) / Number(total)) * 100).toFixed(1)}%`;
}

function fmtMoney(n) {
  return `$${Math.round(Number(n || 0)).toLocaleString('es-AR')}`;
}

async function run() {
  const days = parseDaysArg();
  const client = new pg.Client({
    connectionString: loadDatabaseUrl(),
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 20000,
  });

  const md = [];
  const line = (s = '') => {
    md.push(s);
    console.log(s);
  };

  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');

    const nowIso = new Date().toISOString();
    line(`# Reporte de Uso y Telemetría — Zenko (${nowIso.slice(0, 10)})`);
    line(`> Ventana de telemetría: últimos ${days} días · Consulta 100% READ-ONLY · Sin datos personales`);
    line();

    // ─── SECCIÓN 1: USO REAL HISTÓRICO EN DB ────────────────────────────
    line('## 1. Uso real histórico en la base de datos');
    const summaryQ = await client.query(`
      SELECT
        (SELECT count(*) FROM public.orders) AS orders,
        (SELECT count(*) FROM public.order_items) AS items,
        (SELECT count(*) FROM public.clients WHERE business = 'zenco') AS clients,
        (SELECT count(*) FROM public.zenco_finances) AS finances,
        (SELECT count(*) FROM public.zenco_finances WHERE type = 'expense') AS expenses,
        (SELECT count(*) FROM public.garment_photos) AS photos,
        (SELECT count(*) FROM public.notifications) AS notifications,
        (SELECT count(*) FROM public.notifications WHERE read = true) AS notifications_read,
        (SELECT count(*) FROM public.chat_messages WHERE business = 'zenco') AS chat_messages,
        (SELECT max("createdAt") FROM public.chat_messages WHERE business = 'zenco') AS chat_last_at,
        (SELECT count(*) FROM public.appointments) AS mg_appointments,
        (SELECT count(*) FROM public.orders WHERE deposit > 0) AS orders_with_deposit,
        (SELECT count(*) FROM public.orders WHERE location IS NOT NULL AND trim(location) <> '') AS orders_with_location,
        (SELECT count(*) FROM public.orders WHERE "scanCount" > 0) AS orders_qr_scanned,
        (SELECT count(*) FROM public.orders WHERE status = 'listo' AND COALESCE("statusChangedAt", "deliveryDate") < to_char(now() - interval '7 days', 'YYYY-MM-DD')) AS stale_ready_7d,
        (SELECT count(*) FROM (SELECT "orderId" FROM public.order_items GROUP BY "orderId" HAVING count(*) > 1) s) AS multi_item_orders,
        (SELECT round(avg(CASE WHEN "intakeDate" ~ '^\\d{4}-\\d{2}-\\d{2}$' AND "deliveryDate" ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN ("deliveryDate"::date - "intakeDate"::date) END)::numeric, 1) FROM public.orders) AS avg_lead_days,
        (SELECT min("createdAt") FROM public.orders) AS first_order_at,
        (SELECT max("createdAt") FROM public.orders) AS last_order_at
    `);
    const s = summaryQ.rows[0];
    const totalOrders = Number(s.orders);

    line(`- **Órdenes:** ${s.orders} (${new Date(s.first_order_at).toISOString().slice(0, 10)} → ${new Date(s.last_order_at).toISOString().slice(0, 10)})`);
    line(`- **Prendas / ítems:** ${s.items} (promedio ${(Number(s.items) / Math.max(totalOrders, 1)).toFixed(2)} por orden)`);
    line(`- **Clientes Zenko:** ${s.clients}`);
    line(`- **Movimientos de caja:** ${s.finances} (${s.expenses} gastos)`);
    line(`- **Plazo promedio prometido (ingreso → entrega):** ${s.avg_lead_days ?? 'N/A'} días`);
    line(`- **Prendas "listo" hace > 7 días sin retirar:** ${s.stale_ready_7d}`);
    line();

    line('### Matriz de adopción de funcionalidades');
    line('| Funcionalidad | Uso actual | Adopción |');
    line('|---|---:|---:|');
    line(`| Seña / depósito (\`deposit > 0\`) | ${s.orders_with_deposit} órdenes | ${pct(s.orders_with_deposit, totalOrders)} |`);
    line(`| Múltiples prendas por orden | ${s.multi_item_orders} órdenes | ${pct(s.multi_item_orders, totalOrders)} |`);
    line(`| Ubicación física (\`location\`) | ${s.orders_with_location} órdenes | ${pct(s.orders_with_location, totalOrders)} |`);
    line(`| Consulta pública por QR (\`scanCount > 0\`) | ${s.orders_qr_scanned} órdenes | ${pct(s.orders_qr_scanned, totalOrders)} |`);
    line(`| Fotos de prendas (\`garment_photos\`) | ${s.photos} fotos | ${s.photos === '0' ? 'Sin uso' : 'Activa'} |`);
    line(`| Notificaciones de prenda lista | ${s.notifications} (${s.notifications_read} leídas) | ${pct(s.notifications_read, s.notifications)} leídas |`);
    line(`| Registro de gastos en caja | ${s.expenses} gastos | ${pct(s.expenses, s.finances)} de caja |`);
    line(`| Chat Bot IA (\`chat_messages\`) | ${s.chat_messages} msgs (último: ${s.chat_last_at ? new Date(s.chat_last_at).toISOString().slice(0, 10) : 'nunca'}) | ${Number(s.chat_messages) > 0 ? 'Histórico' : 'Sin uso'} |`);
    line(`| MG Masajes (\`appointments\`) | ${s.mg_appointments} turnos | Sin uso real |`);
    line();

    // Distribución de estados
    const statusQ = await client.query(`
      SELECT status, count(*) AS cnt
      FROM public.orders
      GROUP BY 1 ORDER BY cnt DESC
    `);
    line('### Estado actual de las órdenes');
    line('| Estado | Órdenes | % |');
    line('|---|---:|---:|');
    for (const r of statusQ.rows) {
      line(`| ${r.status} | ${r.cnt} | ${pct(r.cnt, totalOrders)} |`);
    }
    line();

    // Evolución mensual
    const monthlyQ = await client.query(`
      WITH o AS (
        SELECT to_char("createdAt" AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM') AS month,
               count(*) AS orders
        FROM public.orders GROUP BY 1
      ),
      f AS (
        SELECT substring(date, 1, 7) AS month,
               sum(CASE WHEN type = 'income' THEN amount ELSE 0 END) AS income,
               sum(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expense
        FROM public.zenco_finances GROUP BY 1
      )
      SELECT COALESCE(o.month, f.month) AS month,
             COALESCE(o.orders, 0) AS orders,
             COALESCE(f.income, 0) AS income,
             COALESCE(f.expense, 0) AS expense
      FROM o FULL OUTER JOIN f ON o.month = f.month
      ORDER BY 1
    `);
    line('### Evolución mensual');
    line('| Mes | Órdenes | Ingresos | Gastos |');
    line('|---|---:|---:|---:|');
    for (const r of monthlyQ.rows) {
      line(`| ${r.month} | ${r.orders} | ${fmtMoney(r.income)} | ${fmtMoney(r.expense)} |`);
    }
    line();

    // Recurrencia de clientes
    const recurQ = await client.query(`
      SELECT bucket, count(*) AS clients FROM (
        SELECT CASE
          WHEN cnt = 1 THEN '1 orden'
          WHEN cnt = 2 THEN '2 órdenes'
          WHEN cnt BETWEEN 3 AND 5 THEN '3-5 órdenes'
          ELSE '6+ órdenes'
        END AS bucket,
        CASE WHEN cnt = 1 THEN 1 WHEN cnt = 2 THEN 2 WHEN cnt BETWEEN 3 AND 5 THEN 3 ELSE 4 END AS ord
        FROM (
          SELECT COALESCE("clientId", "clientPhone") AS key, count(*) AS cnt
          FROM public.orders
          GROUP BY 1
        ) t
      ) b
      GROUP BY bucket, ord ORDER BY ord
    `);
    line('### Recurrencia de clientes');
    line('| Frecuencia | Clientes |');
    line('|---|---:|');
    for (const r of recurQ.rows) line(`| ${r.bucket} | ${r.clients} |`);
    line();

    // Días y horas pico (AR)
    const dowQ = await client.query(`
      SELECT extract(dow FROM "createdAt" AT TIME ZONE 'America/Argentina/Buenos_Aires')::int AS dow,
             count(*) AS cnt
      FROM public.orders GROUP BY 1 ORDER BY 1
    `);
    const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    line('### Carga de órdenes por día de la semana (Argentina)');
    line('| Día | Órdenes |');
    line('|---|---:|');
    for (const r of dowQ.rows) line(`| ${dayNames[r.dow]} | ${r.cnt} |`);
    line();

    const hourQ = await client.query(`
      SELECT extract(hour FROM "createdAt" AT TIME ZONE 'America/Argentina/Buenos_Aires')::int AS hr,
             count(*) AS cnt
      FROM public.orders GROUP BY 1 ORDER BY cnt DESC LIMIT 6
    `);
    line('### Top 6 horas pico de carga (hora Argentina)');
    for (const r of hourQ.rows) {
      line(`- **${String(r.hr).padStart(2, '0')}:00 hs:** ${r.cnt} órdenes`);
    }
    line();

    // Top 10 tipos de arreglo
    const repairQ = await client.query(`
      SELECT lower(trim("repairType")) AS repair, count(*) AS cnt, round(avg(price)::numeric, 0) AS avg_price
      FROM public.order_items
      WHERE trim("repairType") <> ''
      GROUP BY 1 ORDER BY cnt DESC LIMIT 10
    `);
    line('### Top 10 tipos de arreglo');
    line('| Arreglo | Cantidad | Precio prom. |');
    line('|---|---:|---:|');
    for (const r of repairQ.rows) {
      line(`| ${r.repair} | ${r.cnt} | ${fmtMoney(r.avg_price)} |`);
    }
    line();

    // ─── SECCIÓN 2: TELEMETRÍA VIVA (usage_events) ────────────────────
    line(`## 2. Telemetría viva (\`usage_events\`, últimos ${days} días)`);
    const existsQ = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'usage_events'
      ) AS exists
    `);

    if (!existsQ.rows[0].exists) {
      line('> La tabla `usage_events` todavía no existe en producción (pendiente deploy/migración).');
    } else {
      const totalsQ = await client.query(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE source = 'api') AS api_cnt,
                count(*) FILTER (WHERE source = 'frontend') AS fe_cnt,
                count(*) FILTER (WHERE actor = 'staff') AS staff_cnt,
                count(*) FILTER (WHERE actor = 'client') AS client_cnt
         FROM public.usage_events
         WHERE "createdAt" >= now() - ($1::int || ' days')::interval`,
        [days],
      );
      const t = totalsQ.rows[0];
      line(`- **Eventos totales:** ${t.total} (API: ${t.api_cnt} · Frontend: ${t.fe_cnt} · Staff: ${t.staff_cnt} · Clientes: ${t.client_cnt})`);

      if (Number(t.total) === 0) {
        line('> La tabla ya está activa y lista; empezará a llenarse con las próximas visitas de Ana y sus clientes.');
      } else {
        const epQ = await client.query(
          `SELECT event, count(*) AS cnt,
                  count(*) FILTER (WHERE "statusCode" >= 400) AS errs,
                  round(avg("durationMs")::numeric, 0) AS avg_ms,
                  max("durationMs") AS max_ms
           FROM public.usage_events
           WHERE source = 'api' AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC LIMIT 15`,
          [days],
        );
        line();
        line('### Top Endpoints API');
        line('| Endpoint | Llamados | Errores | Avg ms | Max ms |');
        line('|---|---:|---:|---:|---:|');
        for (const r of epQ.rows) {
          line(`| \`${r.event}\` | ${r.cnt} | ${r.errs} | ${r.avg_ms ?? 0} | ${r.max_ms ?? 0} |`);
        }

        const actQ = await client.query(
          `SELECT event, COALESCE(feature, '-') AS feature, count(*) AS cnt
           FROM public.usage_events
           WHERE source = 'frontend' AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1, 2 ORDER BY cnt DESC LIMIT 15`,
          [days],
        );
        line();
        line('### Top Acciones Frontend');
        line('| Evento | Feature | Cantidad |');
        line('|---|---|---:|');
        for (const r of actQ.rows) line(`| ${r.event} | ${r.feature} | ${r.cnt} |`);

        const featQ = await client.query(
          `SELECT feature, count(*) AS cnt
           FROM public.usage_events
           WHERE feature IS NOT NULL AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC`,
          [days],
        );
        const seen = new Set(featQ.rows.map((r) => r.feature));
        const unused = KNOWN_ZENKO_FEATURES.filter((f) => !seen.has(f));
        line();
        line(`- **Features sin actividad en ${days} días:** ${unused.length ? unused.join(', ') : 'ninguna'}`);

        const devQ = await client.query(
          `SELECT COALESCE("deviceType", 'unknown') AS device, count(*) AS cnt
           FROM public.usage_events
           WHERE "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC`,
          [days],
        );
        line();
        line('### Dispositivos');
        for (const r of devQ.rows) line(`- **${r.device}:** ${r.cnt}`);
      }
    }

    // ─── SECCIÓN 3: EXPERIENCIA DEL CLIENTE (QR, TICKET Y PORTAL PÚBLICO) ───
    line();
    line('## 3. Experiencia del Cliente — Escaneos QR y Portal Público');

    const qrHistQ = await client.query(`
      SELECT
        count(*) FILTER (WHERE "createdAt" >= '2026-05-01T00:00:00Z') AS orders_since_qr,
        count(*) FILTER (WHERE "scanCount" > 0) AS orders_scanned,
        COALESCE(sum("scanCount"), 0) AS total_scans,
        count(DISTINCT COALESCE("clientId", "clientPhone")) FILTER (WHERE "scanCount" > 0) AS unique_clients_scanned,
        round(avg("scanCount") FILTER (WHERE "scanCount" > 0)::numeric, 2) AS avg_scans_per_order
      FROM public.orders
    `);
    const qh = qrHistQ.rows[0];
    line();
    line('### Histórico acumulado (tabla `orders`)');
    line(`- **Clientes únicos que escanearon:** ${qh.unique_clients_scanned}`);
    line(`- **Órdenes escaneadas:** ${qh.orders_scanned} / ${qh.orders_since_qr} desde mayo 2026 (${pct(qh.orders_scanned, qh.orders_since_qr)})`);
    line(`- **Escaneos acumulados totales:** ${qh.total_scans} (promedio ${qh.avg_scans_per_order ?? 0} por orden escaneada)`);

    const qrMonthQ = await client.query(`
      SELECT substring("lastScannedAt", 1, 7) AS month,
             count(*) AS orders_scanned,
             sum("scanCount") AS total_scans
      FROM public.orders
      WHERE "scanCount" > 0 AND "lastScannedAt" IS NOT NULL
      GROUP BY 1 ORDER BY 1
    `);
    if (qrMonthQ.rows.length > 0) {
      line();
      line('| Mes (último escaneo) | Órdenes | Escaneos |');
      line('|---|---:|---:|');
      for (const r of qrMonthQ.rows) {
        line(`| ${r.month} | ${r.orders_scanned} | ${r.total_scans} |`);
      }
    }

    const qrTopQ = await client.query(`
      SELECT o."orderNumber",
             split_part(trim(o."clientName"), ' ', 1) AS first_name,
             o.status,
             o."scanCount",
             substring(o."lastScannedAt", 1, 10) AS last_scan_date,
             (SELECT count(*) FROM public.orders o2
              WHERE COALESCE(o2."clientId", o2."clientPhone") = COALESCE(o."clientId", o."clientPhone")) AS client_total_orders
      FROM public.orders o
      WHERE o."scanCount" > 0
      ORDER BY o."scanCount" DESC, o."lastScannedAt" DESC NULLS LAST
      LIMIT 10
    `);
    if (qrTopQ.rows.length > 0) {
      line();
      line('### Top 10 órdenes más consultadas por QR (sin teléfonos)');
      line('| Orden | Cliente | Estado | Escaneos | Últ. escaneo | Órdenes del cliente |');
      line('|---:|---|---|---:|---|---:|');
      for (const r of qrTopQ.rows) {
        line(`| #${r.orderNumber} | ${r.first_name || '-'} | ${r.status} | ${r.scanCount} | ${r.last_scan_date || '-'} | ${r.client_total_orders} |`);
      }
    }

    if (existsQ.rows[0].exists) {
      line();
      line(`### Telemetría granular de clientes (\`usage_events\`, últimos ${days} días)`);
      const qrEventsQ = await client.query(
        `SELECT event, count(*) AS cnt
         FROM public.usage_events
         WHERE event IN ('qr_order_scan','qr_order_not_found','public_order_viewed','public_order_error','public_order_retry_click','public_order_time_spent')
           AND "createdAt" >= now() - ($1::int || ' days')::interval
         GROUP BY 1 ORDER BY cnt DESC`,
        [days],
      );
      if (qrEventsQ.rows.length === 0) {
        line('> Sin eventos granulares de QR aún en esta ventana. Se llenarán automáticamente cuando los clientes escaneen su ticket.');
      } else {
        const countsMap = Object.fromEntries(qrEventsQ.rows.map((r) => [r.event, r.cnt]));
        line(`- **Escaneos exitosos (\`qr_order_scan\`):** ${countsMap.qr_order_scan ?? 0} · **No encontrados (404):** ${countsMap.qr_order_not_found ?? 0}`);
        line(`- **Vistas portal (\`public_order_viewed\`):** ${countsMap.public_order_viewed ?? 0} · **Errores UI:** ${countsMap.public_order_error ?? 0} · **Reintentos:** ${countsMap.public_order_retry_click ?? 0}`);

        const qrStatsQ = await client.query(
          `SELECT
             count(DISTINCT metadata->>'clientId') FILTER (WHERE event = 'qr_order_scan' AND metadata->>'clientId' IS NOT NULL) AS unique_clients,
             count(DISTINCT "sessionId") FILTER (WHERE event = 'public_order_viewed' AND "sessionId" IS NOT NULL) AS unique_sessions,
             round(avg((metadata->>'daysSinceIntake')::numeric) FILTER (WHERE event = 'qr_order_scan' AND metadata->>'daysSinceIntake' ~ '^-?\\d+$'), 1) AS avg_days_since_intake,
             round(avg((metadata->>'daysUntilDelivery')::numeric) FILTER (WHERE event = 'qr_order_scan' AND metadata->>'daysUntilDelivery' ~ '^-?\\d+$'), 1) AS avg_days_until_delivery,
             round(avg("durationMs") FILTER (WHERE event = 'public_order_time_spent') / 1000.0, 1) AS avg_read_seconds
           FROM public.usage_events
           WHERE "createdAt" >= now() - ($1::int || ' days')::interval`,
          [days],
        );
        const qs = qrStatsQ.rows[0];
        line(`- **Clientes únicos (API):** ${qs.unique_clients} · **Sesiones únicas (Web):** ${qs.unique_sessions}`);
        line(`- **Días promedio desde ingreso:** ${qs.avg_days_since_intake ?? 'N/A'} · **Días promedio hasta entrega:** ${qs.avg_days_until_delivery ?? 'N/A'} · **Tiempo lectura promedio:** ${qs.avg_read_seconds ?? 'N/A'}s`);

        const srcQ = await client.query(
          `SELECT COALESCE(metadata->>'src', 'direct') AS src, count(*) AS cnt
           FROM public.usage_events
           WHERE event = 'qr_order_scan' AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC`,
          [days],
        );
        if (srcQ.rows.length > 0) {
          line(`- **Origen:** ${srcQ.rows.map((r) => `${r.src} (${r.cnt})`).join(' · ')}`);
        }

        const qrStatusQ = await client.query(
          `SELECT COALESCE(metadata->>'status', 'unknown') AS status, count(*) AS cnt
           FROM public.usage_events
           WHERE event = 'qr_order_scan' AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC`,
          [days],
        );
        if (qrStatusQ.rows.length > 0) {
          line(`- **Estado al escanear:** ${qrStatusQ.rows.map((r) => `${r.status} (${r.cnt})`).join(' · ')}`);
        }

        const qrDevQ = await client.query(
          `SELECT COALESCE("deviceType", 'unknown') AS device, count(*) AS cnt
           FROM public.usage_events
           WHERE actor = 'client' AND event IN ('qr_order_scan', 'public_order_viewed')
             AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC`,
          [days],
        );
        if (qrDevQ.rows.length > 0) {
          line(`- **Dispositivos de clientes:** ${qrDevQ.rows.map((r) => `${r.device} (${r.cnt})`).join(' · ')}`);
        }

        const recentQrQ = await client.query(
          `SELECT to_char(u."createdAt" AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD HH24:MI') AS dt,
                  u.metadata->>'orderNumber' AS order_number,
                  COALESCE(split_part(trim(o."clientName"), ' ', 1), '-') AS first_name,
                  COALESCE(u.metadata->>'status', '-') AS status,
                  COALESCE(u.metadata->>'src', 'direct') AS src,
                  COALESCE(u."deviceType", 'unknown') AS device
           FROM public.usage_events u
           LEFT JOIN public.orders o ON o."orderNumber"::text = u.metadata->>'orderNumber'
           WHERE u.event = 'qr_order_scan' AND u."createdAt" >= now() - ($1::int || ' days')::interval
           ORDER BY u."createdAt" DESC
           LIMIT 15`,
          [days],
        );
        if (recentQrQ.rows.length > 0) {
          line();
          line('#### Escaneos recientes (hora Argentina, sin teléfonos)');
          line('| Fecha/Hora | Orden | Cliente | Estado | Origen | Dispositivo |');
          line('|---|---:|---|---|---|---|');
          for (const r of recentQrQ.rows) {
            line(`| ${r.dt} | #${r.order_number ?? '-'} | ${r.first_name} | ${r.status} | ${r.src} | ${r.device} |`);
          }
        }
      }

      // ─── SECCIÓN 4: ADOPCIÓN DE "SIN RETIRAR" Y RECORDATORIOS (ANA) ───
      line();
      line(`## 4. Adopción de "Sin Retirar" y Recordatorios (Ana, últimos ${days} días)`);

      const uncollectedEventsQ = await client.query(
        `SELECT event, count(*) AS cnt
         FROM public.usage_events
         WHERE event IN (
           'page_view',
           'stale_widget_open_full',
           'stale_widget_whatsapp_click',
           'uncollected_filter_click',
           'uncollected_hide_reminded_toggle',
           'uncollected_search_used',
           'reminder_whatsapp_click',
           'uncollected_mark_delivered',
           'uncollected_delivery_menu_open',
           'uncollected_undo_delivered',
           'uncollected_batch_deliver',
           'qr_mode_select',
           'qr_scan_reminder',
           'qr_reminder_whatsapp_click'
         )
           AND (
             event <> 'page_view' OR feature = 'uncollected'
           )
           AND (
             event <> 'qr_mode_select' OR metadata->>'mode' = 'recordar'
           )
           AND "createdAt" >= now() - ($1::int || ' days')::interval
         GROUP BY 1 ORDER BY cnt DESC`,
        [days],
      );

      if (uncollectedEventsQ.rows.length === 0) {
        line('> Sin eventos registrados aún en "Sin Retirar" ni recordatorios en esta ventana. Se llenarán automáticamente cuando Ana use la sección, el widget o el modo Recordar del escáner QR.');
      } else {
        const uMap = Object.fromEntries(uncollectedEventsQ.rows.map((r) => [r.event, Number(r.cnt)]));

        line();
        line('### Navegación e interacción');
        line(`- **Visitas a "Sin Retirar" (\`page_view\`):** ${uMap.page_view ?? 0}`);
        line(`- **Accesos desde Dashboard (\`stale_widget_open_full\`):** ${uMap.stale_widget_open_full ?? 0}`);
        line(`- **Búsquedas usadas (\`uncollected_search_used\`):** ${uMap.uncollected_search_used ?? 0}`);
        line(`- **Toggle "Ocultar recordados hoy" (\`uncollected_hide_reminded_toggle\`):** ${uMap.uncollected_hide_reminded_toggle ?? 0}`);

        const filterQ = await client.query(
          `SELECT min_days, cnt
           FROM (
             SELECT COALESCE(metadata->>'minDays', '-') AS min_days, count(*) AS cnt
             FROM public.usage_events
             WHERE event = 'uncollected_filter_click'
               AND "createdAt" >= now() - ($1::int || ' days')::interval
             GROUP BY 1
           ) t
           ORDER BY CASE WHEN min_days ~ '^\\d+$' THEN min_days::int ELSE 9999 END`,
          [days],
        );
        if (filterQ.rows.length > 0) {
          line(`- **Filtros por antigüedad:** ${filterQ.rows.map((r) => `+${r.min_days}d (${r.cnt})`).join(' · ')}`);
        }

        const remTierQ = await client.query(
          `SELECT COALESCE(metadata->>'tier', 'sin_tier') AS tier,
                  count(*) AS total,
                  count(*) FILTER (WHERE metadata->>'isResend' = 'true') AS resends,
                  count(*) FILTER (WHERE metadata->>'hasRemainingBalance' = 'true') AS with_balance
           FROM public.usage_events
           WHERE event = 'reminder_whatsapp_click'
             AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY total DESC`,
          [days],
        );

        const widgetTierQ = await client.query(
          `SELECT COALESCE(metadata->>'tier', 'sin_tier') AS tier, count(*) AS cnt
           FROM public.usage_events
           WHERE event = 'stale_widget_whatsapp_click'
             AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY cnt DESC`,
          [days],
        );

        const delivTierQ = await client.query(
          `SELECT COALESCE(metadata->>'tier', 'sin_tier') AS tier,
                  count(*) AS total,
                  count(*) FILTER (WHERE metadata->>'wasRemindedToday' = 'true') AS reminded_same_day
           FROM public.usage_events
           WHERE event = 'uncollected_mark_delivered'
             AND "createdAt" >= now() - ($1::int || ' days')::interval
           GROUP BY 1 ORDER BY total DESC`,
          [days],
        );

        const delivModeQ = await client.query(
          `SELECT delivery_source, finance_mode, count(*)::int AS cnt
           FROM (
             SELECT
               COALESCE(metadata->>'deliverySource', 'quick_button') AS delivery_source,
               COALESCE(metadata->>'financeMode', 'current_month') AS finance_mode
             FROM public.usage_events
             WHERE event = 'uncollected_mark_delivered'
               AND "createdAt" >= now() - ($1::int || ' days')::interval
           ) t
           GROUP BY 1, 2
           ORDER BY cnt DESC`,
          [days],
        );

        const totalReminders =
          (uMap.reminder_whatsapp_click ?? 0) +
          (uMap.stale_widget_whatsapp_click ?? 0) +
          (uMap.qr_reminder_whatsapp_click ?? 0);

        line();
        line('### Embudo de recordatorios enviados');
        line(`- **Total recordatorios por WhatsApp (3 canales):** ${totalReminders}`);
        line(`- **Desde "Sin Retirar":** ${uMap.reminder_whatsapp_click ?? 0}`);
        if (remTierQ.rows.length > 0) {
          for (const r of remTierQ.rows) {
            line(`  - Tramo \`${r.tier}\`: ${r.total} (reenvíos: ${r.resends} · con saldo pendiente: ${r.with_balance})`);
          }
        }
        line(`- **Desde Dashboard (widget):** ${uMap.stale_widget_whatsapp_click ?? 0}${widgetTierQ.rows.length ? ` (${widgetTierQ.rows.map((r) => `${r.tier}: ${r.cnt}`).join(', ')})` : ''}`);
        line(`- **Desde Escáner QR (modo "Recordar"):** ${uMap.qr_mode_select ?? 0} activaciones → ${uMap.qr_scan_reminder ?? 0} escaneos → ${uMap.qr_reminder_whatsapp_click ?? 0} clics WhatsApp`);

        line();
        line('### Depuración de prendas viejas ("Ya retiró")');
        line(`- **Total marcadas como entregadas desde "Sin Retirar":** ${uMap.uncollected_mark_delivered ?? 0}`);
        line(`- **Aperturas del menú de meses (\`uncollected_delivery_menu_open\`):** ${uMap.uncollected_delivery_menu_open ?? 0}`);
        line(`- **Entregas en lote (\`uncollected_batch_deliver\`):** ${uMap.uncollected_batch_deliver ?? 0}`);
        line(`- **Deshacer usados (\`uncollected_undo_delivered\`):** ${uMap.uncollected_undo_delivered ?? 0}`);
        if (delivModeQ.rows.length > 0) {
          line('- **Modo elegido al entregar (botón rápido vs menú de meses):**');
          for (const r of delivModeQ.rows) {
            line(`  - \`${r.delivery_source}\` / \`${r.finance_mode}\`: ${r.cnt}`);
          }
        }
        if (delivTierQ.rows.length > 0) {
          for (const r of delivTierQ.rows) {
            line(`  - Tramo \`${r.tier}\`: ${r.total} (recordadas ese mismo día: ${r.reminded_same_day})`);
          }
        }
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    await client.end().catch(() => {});
  }

  mkdirSync(backupsDir, { recursive: true });
  const filePath = path.join(backupsDir, `usage-report-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(filePath, md.join('\n') + '\n', 'utf8');
  console.log(`\nReporte guardado en: ${path.relative(rootDir, filePath)}`);
}

run().catch((err) => {
  console.error('Error al generar reporte:', err.message);
  process.exit(1);
});
