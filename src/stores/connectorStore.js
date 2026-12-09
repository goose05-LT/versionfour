// connector_credentials. The highest value row set in the system: one Halo
// key reads every client, one Ninja key reads every organisation.
//
// Secrets are encrypted here on the way in and never leave in the clear.
// Two read paths on purpose: one for a screen, which gets masks, and one for
// a connector, which gets the real thing.

import { query, camelKeys, ConflictError, NotFoundError } from '../db.js';
import { encrypt, decrypt, mask, isMask, isEncrypted } from '../secretbox.js';

// Which config keys are secret, per provider. Adding a vendor means adding a
// line here as well as in the connector registry.
export const SECRET_KEYS = {
  halo: ['clientSecret'],
  huntress: ['apiSecret'],
  easydmarc: ['clientSecret'],
  synergy: ['apiKey'],
  whm: ['apiToken'],
  ninja: ['clientSecret'],
  unifi: ['apiKey'],
  meraki: ['apiKey'],
};

const COLUMNS = `
  id, tenant_id, kind, provider, config, enabled,
  last_tested_at, last_test_ok, last_test_detail,
  version, created_at, updated_at, deleted_at
`;

function secretKeysFor(provider) {
  return SECRET_KEYS[provider] ?? [];
}

function encryptSecrets(provider, config) {
  const out = { ...config };
  for (const key of secretKeysFor(provider)) {
    const value = out[key];
    if (value === null || value === undefined || value === '') {
      delete out[key];
      continue;
    }
    out[key] = isEncrypted(value) ? value : encrypt(value);
  }
  return out;
}

function decryptSecrets(provider, config) {
  const out = { ...(config ?? {}) };
  for (const key of secretKeysFor(provider)) {
    if (out[key] === undefined || out[key] === null) continue;
    out[key] = isEncrypted(out[key]) ? decrypt(out[key]) : out[key];
  }
  return out;
}

function maskSecrets(provider, config) {
  const out = { ...(config ?? {}) };
  for (const key of secretKeysFor(provider)) {
    out[key] = mask(out[key]);
  }
  return out;
}

// What a screen is allowed to see. Secrets come back as a mask, so the
// difference between "no key set" and "key hidden" stays visible.
export async function listForDisplay(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM connector_credentials
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY provider`,
    [tenantId],
  );
  return rows.map(camelKeys).map((row) => ({
    ...row,
    config: maskSecrets(row.provider, row.config),
  }));
}

export async function findForDisplay(tenantId, kind, provider) {
  const row = await findRaw(tenantId, kind, provider);
  if (!row) return null;
  return { ...row, config: maskSecrets(provider, row.config) };
}

// What a connector gets. Never returned from a route.
export async function findForUse(tenantId, kind, provider) {
  const row = await findRaw(tenantId, kind, provider);
  if (!row) return null;
  return { ...row, config: decryptSecrets(provider, row.config) };
}

// Which provider of a kind is switched on, when a feature wants the PSA
// rather than Halo in particular. Returns the provider key and nothing
// else, because deciding what to do with it is the registry's job and the
// config has secrets in it.
export async function enabledProvidersOfKind(tenantId, kind) {
  const { rows } = await query(
    `SELECT provider FROM connector_credentials
      WHERE tenant_id = $1 AND kind = $2 AND enabled = true AND deleted_at IS NULL
      ORDER BY provider`,
    [tenantId, kind],
  );
  return rows.map((row) => row.provider);
}

async function findRaw(tenantId, kind, provider) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM connector_credentials
      WHERE tenant_id = $1 AND kind = $2 AND provider = $3 AND deleted_at IS NULL`,
    [tenantId, kind, provider],
  );
  return camelKeys(rows[0]) ?? null;
}

// Preserved if blank on write, so nobody retypes a secret to change the
// field next to it. A mask coming back means "leave it alone".
export async function upsert(tenantId, { kind, provider, config = {}, enabled = true, version = null }) {
  const existing = await findRaw(tenantId, kind, provider);

  const merged = { ...(existing?.config ?? {}) };
  for (const [key, value] of Object.entries(config)) {
    if (isMask(value)) continue;
    if (secretKeysFor(provider).includes(key) && (value === null || value === '')) continue;
    merged[key] = value;
  }
  const stored = encryptSecrets(provider, merged);

  if (!existing) {
    const { rows } = await query(
      `INSERT INTO connector_credentials (tenant_id, kind, provider, config, enabled)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUMNS}`,
      [tenantId, kind, provider, JSON.stringify(stored), enabled],
    );
    return camelKeys(rows[0]);
  }

  if (version !== null && Number(version) !== existing.version) {
    throw new ConflictError('This connector was changed by somebody else. Reload and try again.');
  }

  const { rows } = await query(
    `UPDATE connector_credentials
        SET config = $4, enabled = $5, version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND kind = $2 AND provider = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, kind, provider, JSON.stringify(stored), enabled],
  );
  return camelKeys(rows[0]);
}

// Best effort by design: the result of the last attempt is recorded whether
// or not it worked, so a screen can say when it last succeeded.
export async function recordTest(tenantId, kind, provider, { ok, detail = null }) {
  const { rows } = await query(
    `UPDATE connector_credentials
        SET last_tested_at = now(), last_test_ok = $4, last_test_detail = $5, updated_at = now()
      WHERE tenant_id = $1 AND kind = $2 AND provider = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [tenantId, kind, provider, ok, detail === null ? null : String(detail).slice(0, 500)],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function softDelete(tenantId, kind, provider) {
  const { rows } = await query(
    `UPDATE connector_credentials SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND kind = $2 AND provider = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, kind, provider],
  );
  if (rows.length === 0) throw new NotFoundError('No such connector');
  return true;
}
