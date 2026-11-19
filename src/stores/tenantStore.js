// The only store not scoped by tenant, because it is what resolves one.

import { query, camelKeys, NotFoundError } from '../db.js';

const COLUMNS = 'id, slug, name, version, created_at, updated_at, deleted_at';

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
