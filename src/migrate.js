// Applies migrations/NNN_name.sql in order, on boot, before app.listen().
// Append only: if an applied file changed on disk the process refuses to
// start rather than guessing which half of the schema is real.

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getPool } from './db.js';
import { planMigrations, refusalReason } from './domain/migrationPlan.js';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

// App Service overlaps instances during a deploy, so two processes can reach
// this at the same moment. The database decides which one migrates.
const LOCK_KEY = 8470153;

function checksum(sql) {
  // Normalise line endings so a checkout on Windows does not look like an edit.
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

async function readMigrationFiles(dir = MIGRATIONS_DIR) {
  let names;
  try {
    names = await readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const files = [];
  for (const filename of names.filter((n) => n.endsWith('.sql')).sort()) {
    const sql = await readFile(path.join(dir, filename), 'utf8');
    files.push({ filename, sql, checksum: checksum(sql) });
  }
  return files;
}

async function ensureTrackingTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    text PRIMARY KEY,
      version     integer NOT NULL,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now(),
      duration_ms integer NOT NULL DEFAULT 0
    )
  `);
}

export async function migrate({ dir = MIGRATIONS_DIR, log = console } = {}) {
  const files = await readMigrationFiles(dir);
  const client = await getPool().connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await ensureTrackingTable(client);

    const { rows: applied } = await client.query(
      'SELECT filename, checksum FROM schema_migrations',
    );
    const plan = planMigrations(files, applied);

    const refusal = refusalReason(plan);
    if (refusal) throw new Error(refusal);

    if (plan.unknown.length > 0) {
      // Not fatal: a rollback of the code is a legitimate way to get here.
      log.warn(`[migrate] applied but missing from disk: ${plan.unknown.join(', ')}`);
    }

    if (plan.pending.length === 0) {
      log.info(`[migrate] up to date, ${applied.length} applied`);
      return { applied: [], alreadyApplied: applied.length };
    }

    const done = [];
    for (const pending of plan.pending) {
      const file = files.find((f) => f.filename === pending.filename);
      const startedAt = Date.now();
      await client.query('BEGIN');
      try {
        await client.query(file.sql);
        await client.query(
          `INSERT INTO schema_migrations (filename, version, checksum, duration_ms)
           VALUES ($1, $2, $3, $4)`,
          [file.filename, pending.version, file.checksum, Date.now() - startedAt],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file.filename} failed: ${err.message}`);
      }
      log.info(`[migrate] applied ${file.filename} in ${Date.now() - startedAt}ms`);
      done.push(file.filename);
    }
    return { applied: done, alreadyApplied: applied.length };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}

export { checksum, readMigrationFiles };
