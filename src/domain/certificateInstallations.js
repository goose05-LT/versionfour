// Where a certificate is installed, and whether anybody still believes
// it. Pure: no database, no network.
//
// Glyn, 08/12/2026: "I would also like to link SSL certificates to things
// like servers and applications and add notes as to where they are
// installed."
//
// The question this answers is the one asked at 2am, and it is asked in
// both directions. From the certificate: if this lapses on Thursday,
// what stops working. From the server: what is going to break here when
// something expires. Neither is answerable from a list of certificates
// with dates on them, which is what every registrar screen already is.
//
// Three ways to say where, and exactly one per row. The third is the one
// worth defending: a typed location exists because documentation has to
// be able to record a true thing about a server nobody has got round to
// documenting. "On the old Exchange box in the comms room" beats an
// empty tab, and refusing it until somebody creates an asset is how a
// person stops writing things down.

const MAX_LOCATION = 200;
const MAX_NOTE = 4000;

function clean(value, limit) {
  if (value === null || value === undefined) return null;
  const out = String(value).replace(/\r\n/g, '\n').trim();
  return out === '' ? null : out.slice(0, limit);
}

export const TARGETS = Object.freeze([
  {
    key: 'asset',
    label: 'Something we document',
    hint: 'A server, a firewall, a load balancer. The link goes both ways, so that thing\'s own page will say this certificate is on it.',
  },
  {
    key: 'system',
    label: 'A system',
    hint: 'Where the thing it is installed on is a service rather than a box.',
  },
  {
    key: 'location',
    label: 'Somewhere not documented yet',
    hint: 'Typed, because a true thing about an undocumented server is worth more than an empty tab.',
  },
]);

// What a person filled in, checked before it is stored.
//
// Exactly one target, said once. Pointing at an asset and a system in
// the same row is two facts in one row, and nobody can later tell which
// was meant. The database refuses it too; this says so in words rather
// than letting a constraint violation reach the screen as a 500.
export function validateInstallation(input = {}) {
  const assetId = clean(input.installedOnAssetId, 100);
  const systemId = clean(input.installedOnSystemId, 100);
  const location = clean(input.location, MAX_LOCATION);

  const given = [assetId, systemId, location].filter((v) => v !== null);
  if (given.length === 0) {
    return { ok: false, error: 'Say where it is installed: pick something, or type where.' };
  }
  if (given.length > 1) {
    return { ok: false, error: 'Say where it is installed once: either pick something or type where, not both.' };
  }

  const note = clean(input.note, MAX_NOTE);

  return {
    ok: true,
    installation: {
      installedOnAssetId: assetId,
      installedOnSystemId: systemId,
      location,
      note,
    },
  };
}

// What an edit to an existing row means.
//
// Two different requests arrive on the same route. "I have checked this"
// is a confirmation and says nothing about where, so it must not be read
// as an attempt to blank the row. Anything else is the whole row as the
// person left it in the form, and is read as sent.
//
// The temptation is to merge an edit over what is already stored, so a
// caller can send one field. It is wrong here, because the three ways of
// saying where are exclusive: merge a null asset id over a stored one
// and moving a certificate from a server to a typed location comes back
// as "you said where twice", which is the opposite of what happened.
export function installationEdit(body = {}) {
  if (body.confirm === true) return { ok: true, confirm: true, installation: null };
  const checked = validateInstallation({
    installedOnAssetId: body.installedOnAssetId ?? null,
    installedOnSystemId: body.installedOnSystemId ?? null,
    location: body.location ?? null,
    note: body.note ?? null,
  });
  return { ...checked, confirm: false };
}

// How long a record of where something is installed stays believable.
//
// Not a guess at how often things move. A number that says "nobody has
// looked at this in a year" is useful whatever the real churn is,
// because the point is to mark the ones to go and check rather than to
// predict which ones are wrong.
const STALE_DAYS = 180;
const OLD_DAYS = 365;

export function daysSince(iso, today = new Date()) {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  return Math.floor((today.getTime() - then) / 86400000);
}

// Whether anybody has been back to this since they wrote it.
//
// Not synced is not up to date, and the hand written half of this
// product needs the same rule: an installation nobody has confirmed for
// two years is a different fact from one confirmed last week, and the
// screen says which rather than drawing them the same.
export function confidence(row = {}, today = new Date()) {
  const days = daysSince(row.confirmedAt, today);
  if (days === null) {
    return {
      key: 'unconfirmed',
      severity: 'warn',
      label: 'Never confirmed',
      detail: 'Nobody has said they went and checked this.',
      days: null,
    };
  }
  if (days >= OLD_DAYS) {
    return {
      key: 'old',
      severity: 'bad',
      label: `Last confirmed ${Math.floor(days / 365)} year${days >= 730 ? 's' : ''} ago`,
      detail: 'Long enough that somebody should go and look before relying on it.',
      days,
    };
  }
  if (days >= STALE_DAYS) {
    return {
      key: 'stale',
      severity: 'warn',
      label: `Last confirmed ${days} days ago`,
      detail: 'Worth a look next time somebody is in there.',
      days,
    };
  }
  return {
    key: 'fresh',
    severity: null,
    label: days === 0 ? 'Confirmed today' : `Confirmed ${days} days ago`,
    detail: null,
    days,
  };
}

// Where this is, in words, from whichever of the three ways it was said.
//
// An archived target still reads, and says so. A server archived when a
// client was offboarded still had this certificate on it, and a row that
// goes blank reads as though somebody deleted the record.
export function describeWhere(row = {}) {
  if (row.installedOnAssetId) {
    return {
      kind: 'asset',
      name: row.installedOnAssetName ?? 'something that no longer exists',
      id: row.installedOnAssetId,
      archived: Boolean(row.installedOnAssetArchivedAt),
      documented: true,
    };
  }
  if (row.installedOnSystemId) {
    return {
      kind: 'system',
      name: row.installedOnSystemName ?? 'a system that no longer exists',
      id: row.installedOnSystemId,
      archived: false,
      documented: true,
    };
  }
  return {
    kind: 'location',
    name: row.location ?? 'somewhere nobody wrote down',
    id: null,
    archived: false,
    // Said plainly rather than hidden. A typed location is a real
    // answer and also a prompt: that server could be documented.
    documented: false,
  };
}

// One row, ready to draw.
export function describeInstallation(row = {}, today = new Date()) {
  return {
    id: row.id,
    certificateId: row.certificateId,
    clientId: row.clientId,
    note: row.note ?? null,
    position: row.position ?? 0,
    version: row.version,
    confirmedAt: row.confirmedAt ?? null,
    confirmedByName: row.confirmedByName ?? null,
    where: describeWhere(row),
    confidence: confidence(row, today),
  };
}

// The summary a certificate's own record carries, and the sentence an
// outage needs: if this lapses, here is what stops working.
export function summarise(rows = [], today = new Date()) {
  const described = rows.map((row) => describeInstallation(row, today));
  return {
    installations: described,
    counts: {
      places: described.length,
      // Worth counting on its own: these are the places that could be
      // documented properly and are not.
      undocumented: described.filter((d) => !d.where.documented).length,
      needChecking: described.filter((d) => d.confidence.severity !== null).length,
    },
  };
}

// The other direction, read from a server's page: which certificates are
// on this thing, and when each one stops working.
//
// Hand written beats imported here too. The expiry a person typed on the
// certificate is the one shown; the registrar's is the fallback. One
// rule, and this is not a second copy of it: both values arrive on the
// row and the same precedence decides, which is what resolveFieldValue
// does on the record itself.
function certificateExpiry(row = {}) {
  const typed = row.certificateFields?.expires_on ?? null;
  if (typed !== null && typed !== undefined && typed !== '') {
    return { value: String(typed), origin: 'typed' };
  }
  const imported = row.certificateImportedFields?.expires_on?.value ?? null;
  if (imported !== null && imported !== undefined && imported !== '') {
    return { value: String(imported), origin: 'imported' };
  }
  // Absent is not empty. A certificate with no expiry recorded is not
  // one that never expires, and the screen must not draw it as such.
  return { value: null, origin: 'none' };
}

export function describeCertificatesHere(rows = [], today = new Date()) {
  const here = rows.map((row) => {
    const expiry = certificateExpiry(row);
    return {
      installationId: row.id,
      certificateId: row.certificateId,
      name: row.certificateName ?? 'a certificate that no longer exists',
      status: row.certificateStatus ?? null,
      expiresOn: expiry.value,
      expiresOrigin: expiry.origin,
      daysLeft: expiry.value === null ? null : -daysSince(`${expiry.value}T00:00:00Z`, today),
      note: row.note ?? null,
      confidence: confidence(row, today),
    };
  });

  // Soonest first, because the one about to lapse is the one somebody
  // needs. A certificate with no recorded expiry goes last rather than
  // first: unknown is not urgent, it is unknown.
  here.sort((a, b) => {
    if (a.daysLeft === b.daysLeft) return String(a.name).localeCompare(String(b.name));
    if (a.daysLeft === null) return 1;
    if (b.daysLeft === null) return -1;
    return a.daysLeft - b.daysLeft;
  });

  return {
    certificates: here,
    counts: {
      here: here.length,
      expiringSoon: here.filter((c) => c.daysLeft !== null && c.daysLeft <= 30).length,
      expiryUnknown: here.filter((c) => c.daysLeft === null).length,
    },
  };
}
