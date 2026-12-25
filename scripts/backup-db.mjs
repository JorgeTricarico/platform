import { readFileSync, mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, 'backend', '.env');
const backupsDir = path.join(rootDir, 'backups');

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const raw = readFileSync(envPath, 'utf8');
  const match = raw.match(/^DATABASE_URL=['"]?([^'"\r\n]+)['"]?/m);
  if (!match) {
    throw new Error('No se encontro DATABASE_URL en backend/.env ni en el entorno.');
  }
  return match[1];
}

function formatTimestamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

async function run() {
  const connectionString = loadDatabaseUrl();
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 20000,
  });

  const now = new Date();
  const tables = {};
  const counts = {};

  try {
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');

    const { rows: tableRows } = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    for (const { table_name: tableName } of tableRows) {
      const safeName = `"public"."${tableName.replace(/"/g, '""')}"`;
      const { rows } = await client.query(`SELECT * FROM ${safeName}`);
      tables[tableName] = rows;
      counts[tableName] = rows.length;
    }

    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    await client.end().catch(() => {});
  }

  mkdirSync(backupsDir, { recursive: true });
  const filename = `prod-backup-${formatTimestamp(now)}.json`;
  const outPath = path.join(backupsDir, filename);
  const payload = {
    timestamp: now.toISOString(),
    schema: 'public',
    counts,
    tables,
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');

  console.log(`Backup read-only creado: ${path.relative(rootDir, outPath)}`);
  console.log('Conteos por tabla:');
  for (const [name, count] of Object.entries(counts)) {
    console.log(`  - ${name}: ${count}`);
  }
}

run().catch((err) => {
  console.error('Error al generar backup:', err.message);
  process.exit(1);
});
