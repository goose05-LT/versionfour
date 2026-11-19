// The pg pool, and the two error types the rest of the application throws.
// Stores are the only modules that import query() and tx().

import pg from 'pg';
import config from './config.js';

export class ConflictError extends Error {
  constructor(message = 'The record changed since it was read') {
    super(message);
    this.name = 'ConflictError';
    this.status = 409;
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Not found') {
    super(message);
    this.name = 'NotFoundError';
    this.status = 404;
  }
}

// Postgres returns bigint as a string by default so precision is not lost.
// audit_log.id is a bigserial that we want as a number in JSON.
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));

// DATE comes back as a Date object otherwise, which is then midnight UTC of
// the day before anywhere east of Greenwich. sync_runs.run_date is a local
// calendar date and nothing else, so it stays the string Postgres sent.
pg.types.setTypeParser(1082, (value) => value);

let pool = null;

export function getPool() {
  if (pool) return pool;
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is not set, so there is no database to talk to');
  }
  pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
    application_name: 'versionfour',
  });
  // An idle client dropped by Azure must not take the process with it.
  pool.on('error', (err) => {
    console.error('[db] idle client error:', err.message);
  });
  return pool;
}

export async function query(text, params) {
  return getPool().query(text, params);
}

// Runs fn inside a transaction, passing it a client with the same query shape.
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('[db] rollback failed:', rollbackErr.message);
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (!pool) return;
  const closing = pool;
  pool = null;
  await closing.end();
}

// Every store maps snake_case to camelCase through here, so the shape of a
// returned object is decided in one place rather than per query.
export function camelKeys(row) {
  if (!row) return null;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())] = value;
  }
  return out;
}

export async function ping() {
  const { rows } = await query('SELECT now() AS at');
  return rows[0].at;
}
