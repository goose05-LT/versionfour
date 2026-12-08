// certificate_installations: where each SSL certificate is actually
// installed, and what a person needs to know about that place. The only
// module with SQL for that table.
//
// Glyn, 08/12/2026: "I would also like to link SSL certificates to things
// like servers and applications and add notes as to where they are
// installed."
//
// Not a subject_link, which carries a label and nothing else. A wildcard
// certificate lives on a load balancer and two web servers and a firewall,
// and each of those needs its own note saying which binding, what breaks
// when it lapses, and who to ring. One row per place.
//
// Three ways to say where, and exactly one per row: an asset we have
// documented, a system in the systems list, or typed text. The third one
// exists because documentation has to be able to record a true thing about
// a server nobody has got round to documenting. "On the old Exchange box in
// the comms room" is worth more than an empty tab.

import {
  query, camelKeys, said, blankToNull, noRowError,
} from '../db.js';

const COLUMNS = `
  id, tenant_id, client_id, certificate_id,
  installed_on_asset_id, installed_on_system_id, location, note,
  confirmed_at, confirmed_by, position,
  created_by, version, created_at, updated_at, deleted_at
`;

// Joined out so a screen can name the thing without a second round trip,
// and so a row whose target was archived still reads rather than going
// blank. The names are read live rather than copied in at write time,
// because a server that gets renamed should not leave this saying the old
// name forever.
const JOINED_COLUMNS = `
  i.id, i.tenant_id, i.client_id, i.certificate_id,
  i.installed_on_asset_id, i.installed_on_system_id, i.location, i.note,
  i.confirmed_at, i.confirmed_by, i.position,
  i.created_by, i.version, i.created_at, i.updated_at, i.deleted_at
`;

const SELECT_WITH_NAMES = `
  SELECT ${JOINED_COLUMNS},
         a.name AS installed_on_asset_name,
         a.archived_at AS installed_on_asset_archived_at,
         s.name AS installed_on_system_name,
         u.name AS confirmed_by_name,
         -- The certificate's own name and facts, for the other
         -- direction. Asked during an outage from the server's page:
         -- what is going to break here when something expires. Without
         -- the expiry joined on, that screen would be a list of names
         -- and the date would be a click away for each one.
         c.name AS certificate_name,
         c.status AS certificate_status,
         c.imported_fields AS certificate_imported_fields,
         c.fields AS certificate_fields
    FROM certificate_installations i
    LEFT JOIN assets  a ON a.id = i.installed_on_asset_id
    LEFT JOIN systems s ON s.id = i.installed_on_system_id
    LEFT JOIN users   u ON u.id = i.confirmed_by
    LEFT JOIN assets  c ON c.id = i.certificate_id
`;

// Every place one certificate is installed.
export async function listForCertificate(tenantId, certificateId) {
  const { rows } = await query(
    `${SELECT_WITH_NAMES}
      WHERE i.tenant_id = $1 AND i.certificate_id = $2 AND i.deleted_at IS NULL
      ORDER BY i.position, i.created_at`,
    [tenantId, certificateId],
  );
  return rows.map(camelKeys);
}

// The other direction, and the one asked during an outage: what is going to
// stop working when this server's certificate lapses. Reads the certificate
// asset's own name and expiry-bearing columns are not here, so the service
// joins those on.
export async function listForInstalledAsset(tenantId, assetId) {
  const { rows } = await query(
    `${SELECT_WITH_NAMES}
      WHERE i.tenant_id = $1 AND i.installed_on_asset_id = $2 AND i.deleted_at IS NULL
      ORDER BY i.position, i.created_at`,
    [tenantId, assetId],
  );
  return rows.map(camelKeys);
}

export async function listForClient(tenantId, clientId) {
  const { rows } = await query(
    `${SELECT_WITH_NAMES}
      WHERE i.tenant_id = $1 AND i.client_id = $2 AND i.deleted_at IS NULL
      ORDER BY i.position, i.created_at`,
    [tenantId, clientId],
  );
  return rows.map(camelKeys);
}

export async function find(tenantId, id) {
  const { rows } = await query(
    `${SELECT_WITH_NAMES}
      WHERE i.tenant_id = $1 AND i.id = $2 AND i.deleted_at IS NULL`,
    [tenantId, id],
  );
  return rows[0] ? camelKeys(rows[0]) : null;
}

export async function create(tenantId, data) {
  const { rows } = await query(
    `INSERT INTO certificate_installations
       (tenant_id, client_id, certificate_id,
        installed_on_asset_id, installed_on_system_id, location, note,
        confirmed_at, confirmed_by, position, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7,
             CASE WHEN $8::boolean THEN now() ELSE NULL END, $9, $10, $11)
     RETURNING ${COLUMNS}`,
    [
      tenantId,
      data.clientId,
      data.certificateId,
      data.installedOnAssetId ?? null,
      data.installedOnSystemId ?? null,
      blankToNull(data.location ?? null),
      blankToNull(data.note ?? null),
      // Writing it down is confirming it. Somebody typed this today, so
      // today is when it was last known to be true.
      true,
      data.createdBy ?? null,
      data.position ?? 0,
      data.createdBy ?? null,
    ],
  );
  return camelKeys(rows[0]);
}

export async function update(tenantId, id, version, data) {
  const { rows } = await query(
    `UPDATE certificate_installations
        SET installed_on_asset_id = CASE WHEN $4::boolean THEN $5::uuid
                                         ELSE installed_on_asset_id END,
            installed_on_system_id = CASE WHEN $6::boolean THEN $7::uuid
                                          ELSE installed_on_system_id END,
            location = CASE WHEN $8::boolean THEN $9 ELSE location END,
            note = CASE WHEN $10::boolean THEN $11 ELSE note END,
            position = COALESCE($12, position),
            -- Confirming is its own act. Editing the note does not move
            -- the date, because a correction to the wording is not
            -- somebody having gone and looked.
            confirmed_at = CASE WHEN $13::boolean THEN now() ELSE confirmed_at END,
            confirmed_by = CASE WHEN $13::boolean THEN $14::uuid ELSE confirmed_by END,
            version = version + 1,
            updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING ${COLUMNS}`,
    [
      tenantId, id, version,
      said(data, 'installedOnAssetId'), data.installedOnAssetId ?? null,
      said(data, 'installedOnSystemId'), data.installedOnSystemId ?? null,
      said(data, 'location'), blankToNull(data.location ?? null),
      said(data, 'note'), blankToNull(data.note ?? null),
      data.position ?? null,
      Boolean(data.confirm), data.confirmedBy ?? null,
    ],
  );
  if (!rows[0]) {
    throw await noRowError('certificate_installations', tenantId, id, {
      thing: 'installation',
      conflict: 'this installation changed since you loaded it',
    });
  }
  return camelKeys(rows[0]);
}

// Nothing is hard deleted. A certificate that used to be on a server is a
// fact somebody may need next week when working out what changed.
export async function remove(tenantId, id, version) {
  const { rows } = await query(
    `UPDATE certificate_installations
        SET deleted_at = now(), version = version + 1, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
      RETURNING id`,
    [tenantId, id, version],
  );
  if (!rows[0]) {
    throw await noRowError('certificate_installations', tenantId, id, {
      thing: 'installation',
      conflict: 'this installation changed since you loaded it',
    });
  }
  return { id };
}

// How many places each of these certificates is installed, in one query, so
// a list screen can say "3 places" without asking per row.
export async function countsByCertificate(tenantId, certificateIds = []) {
  const ids = [...new Set(certificateIds.map(String).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await query(
    `SELECT certificate_id, count(*)::int AS places
       FROM certificate_installations
      WHERE tenant_id = $1 AND certificate_id = ANY($2::uuid[]) AND deleted_at IS NULL
      GROUP BY certificate_id`,
    [tenantId, ids],
  );
  return new Map(rows.map((row) => [String(row.certificate_id), row.places]));
}
