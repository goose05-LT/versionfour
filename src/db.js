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

// --- saying nothing, and saying nothing is there ----------------------------
//
// A PATCH carries the fields somebody changed. Two of those are easy to
// confuse and must never be:
//
//   not in the payload  -> leave this column alone
//   there, and empty    -> empty this column
//
// COALESCE($n, column) cannot tell them apart, because both arrive as
// null. A store written with it silently ignores every instruction to
// empty a field: the edit form sends `url: null` for a box somebody has
// cleared, the old address comes back, and nothing on screen says no.
// Found on systems on 02/12/2026 and then in nine more places.
//
// So each nullable column takes a flag beside it instead:
//
//   url = CASE WHEN $5::boolean THEN $6 ELSE url END
//   ...
//   said(data, 'url'), blankToNull(data.url ?? null),
//
// A column that is NOT NULL, or an ordering position, keeps COALESCE.
// There is no such thing as emptying those, so there is nothing to tell
// apart.

// undefined counts as not said, as well as absent. A payload built with
// `{ ...body, extra }` can carry a key whose value is undefined, and
// that is a key nobody typed. Clearing a field is done with null or an
// empty string, both of which somebody meant.
export function said(data, key) {
  return Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined;
}

// An empty box is not a value. '' stored where null belongs is the
// "absent is not empty" rule broken where nobody looks: two rows, one
// with no address and one with an address of '', read the same on every
// screen and behave differently in every query.
export function blankToNull(value) {
  return typeof value === 'string' && value.trim() === '' ? null : value;
}

// --- why an update matched nothing ------------------------------------------
//
// `UPDATE ... WHERE id = $1 AND version = $2` returning no row has two
// causes, and they want opposite things from the person:
//
//   the version moved on -> somebody else edited it. Reload and redo.
//   the row is gone      -> stop. There is nothing to reload.
//
// Most of the stores answered "changed since you loaded it" for both,
// which sends somebody to reload a screen for a thing that is not there
// any more. One extra read, only on the path that has already failed.
//
// The table name is interpolated because a parameter cannot carry one.
// Every caller passes a literal from this codebase, and the shape check
// is here so that stays true however this is called later.
export async function noRowError(table, tenantId, id, { thing, conflict }) {
  if (!/^[a-z_]+$/.test(table)) throw new Error(`not a table name: ${table}`);
  const { rows } = await query(
    `SELECT 1 FROM ${table} WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? new ConflictError(conflict) : new NotFoundError(`${thing} not found`);
}

export async function ping() {
  const { rows } = await query('SELECT now() AS at');
  return rows[0].at;
}
