// standard_signals: which measurement answers a standard, and what
// counts as met. The only place with SQL for that table.
//
// Same shape as feature_sources, for the same reason: what a vendor
// measures and what Lindentech calls a standard are two different
// things, and the join between them is a stored decision rather than
// a rule in the code.

import { query, camelKeys } from '../db.js';

const COLUMNS = `
  id, tenant_id, standard_id, source, signal_key, rule,
  created_by, version, created_at, updated_at
`;

export async function list(tenantId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM standard_signals
      WHERE tenant_id = $1 AND deleted_at IS NULL
      ORDER BY source, signal_key`,
    [tenantId],
  );
  return rows.map(camelKeys);
}

// A Map from standard id to { source, signalKey, rule }. What the
// suggester asks for.
export async function byStandard(tenantId) {
  const rows = await list(tenantId);
  return new Map(rows.map((row) => [
    String(row.standardId),
    { source: row.source, signalKey: row.signalKey, rule: row.rule },
  ]));
}

export async function findForStandard(tenantId, standardId) {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM standard_signals
      WHERE tenant_id = $1 AND standard_id = $2 AND deleted_at IS NULL`,
    [tenantId, standardId],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

// One signal per standard, so this replaces rather than adds. Two
// systems answering one standard needs a rule for disagreement and
// there is no honest one.
export async function setForStandard(tenantId, { standardId, source, signalKey, rule, createdBy = null }) {
  const { rows } = await query(
    `INSERT INTO standard_signals (tenant_id, standard_id, source, signal_key, rule, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tenant_id, standard_id) WHERE deleted_at IS NULL
     DO UPDATE SET
       source = EXCLUDED.source,
       signal_key = EXCLUDED.signal_key,
       rule = EXCLUDED.rule,
       created_by = EXCLUDED.created_by,
       version = standard_signals.version + 1,
       updated_at = now()
     RETURNING ${COLUMNS}`,
    [tenantId, standardId, source, signalKey, JSON.stringify(rule), createdBy],
  );
  return camelKeys(rows[0]);
}

// Nothing is hard deleted. An assessment that was suggested from this
// rule keeps its own frozen copy either way.
export async function clearForStandard(tenantId, standardId) {
  const { rowCount } = await query(
    `UPDATE standard_signals SET deleted_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND standard_id = $2 AND deleted_at IS NULL`,
    [tenantId, standardId],
  );
  return rowCount;
}
