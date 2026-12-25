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
