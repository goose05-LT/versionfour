// The only store not scoped by tenant, because it is what resolves one.

import { query, camelKeys, NotFoundError } from '../db.js';

const COLUMNS = 'id, slug, name, provisioned_at, version, created_at, updated_at, deleted_at';

export async function findBySlug(slug) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM tenants WHERE lower(slug) = lower($1) AND deleted_at IS NULL`,
    [slug],
  );
  return camelKeys(rows[0]) ?? null;
}

export async function requireBySlug(slug) {
  const tenant = await findBySlug(slug);
  if (!tenant) {
    throw new NotFoundError(`No tenant with slug "${slug}". Migrations seed "lindentech" on boot.`);
  }
  return tenant;
}

export async function findById(id) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM tenants WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
  return camelKeys(rows[0]) ?? null;
}

// Creating one. The only write in this store, and the thing that
// turns "one deployment per tenant" from a sentence into something a
// script can do.
export async function create({ slug, name }) {
  const { rows } = await query(
    `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING ${COLUMNS}`,
    [String(slug).trim().toLowerCase(), String(name).trim()],
  );
  return camelKeys(rows[0]);
}

// When the catalogue was first applied. Set once: a tenant whose
// administrator has since deleted every standard has still been
// provisioned, and helpfully putting them all back is not a feature.
export async function markProvisioned(id) {
  const { rows } = await query(
    `UPDATE tenants SET provisioned_at = COALESCE(provisioned_at, now()), updated_at = now()
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}
