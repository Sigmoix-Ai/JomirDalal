// PostgreSQL (Supabase) access via node-postgres.
//   one(sql, ...params) -> first row or null      all(sql, ...params) -> rows
//   run(sql, ...params) -> { rowCount, rows }     tx(async () => {...}) -> runs inside a transaction
// SQL uses `?` placeholders (converted to $1, $2, ...). Inside tx(), every helper call automatically
// uses the transaction's client (AsyncLocalStorage), so callers don't pass clients around.
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const config = require('./config');

// BIGINT / COUNT(*) come back as strings by default; all our values fit safely in a JS number.
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));   // int8
types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is not set. Use your Supabase connection string (Project Settings → Database → Connection string). See README.');
}

function sslOption() {
  if (config.dbSsl === 'disable') return false;
  if (config.dbCaCert) return { ca: fs.readFileSync(config.dbCaCert, 'utf8'), rejectUnauthorized: true };
  // Supabase requires TLS. Without the project's CA certificate we encrypt but cannot verify the chain.
  return { rejectUnauthorized: false };
}

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: sslOption(),
  max: config.dbPoolMax,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
});
pool.on('error', (e) => console.error('[db] idle client error:', e.message));
if (config.dbSchema) {
  if (!/^[a-z_][a-z0-9_]*$/.test(config.dbSchema)) throw new Error('DATABASE_SCHEMA must be a simple lowercase identifier');
  pool.on('connect', (c) => c.query(`SET search_path TO ${config.dbSchema}, public`));
}

const txStore = new AsyncLocalStorage();

// Convert `?` placeholders to $1..$n, skipping quoted strings.
const cache = new Map();
function toPg(sql) {
  let out = cache.get(sql);
  if (out) return out;
  let n = 0; let quote = null; out = '';
  for (const ch of sql) {
    if (quote) { if (ch === quote) quote = null; out += ch; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    out += ch === '?' ? `$${++n}` : ch;
  }
  cache.set(sql, out);
  return out;
}

async function query(sql, params) {
  const client = txStore.getStore() || pool;
  return client.query(toPg(sql), params);
}

const one = async (sql, ...p) => (await query(sql, p)).rows[0] || null;
const all = async (sql, ...p) => (await query(sql, p)).rows;
const run = async (sql, ...p) => query(sql, p);

async function tx(fn) {
  if (txStore.getStore()) return fn(); // already inside a transaction
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await txStore.run(client, fn);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function getSetting(key, fallback = null) {
  const r = await one('SELECT value FROM settings WHERE key = ?', key);
  return r ? r.value : fallback;
}
async function setSetting(key, value) {
  await run(`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`, key, String(value));
}

// Applies supabase/migrations/*.sql in order (each file is idempotent).
async function migrate() {
  const dir = path.join(config.root, 'supabase', 'migrations');
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(728351)'); // one instance migrates at a time
    if (config.dbSchema) await client.query(`CREATE SCHEMA IF NOT EXISTS ${config.dbSchema}`);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(728351)').catch(() => {});
    client.release();
  }
}

module.exports = { pool, one, all, run, tx, getSetting, setSetting, migrate };
