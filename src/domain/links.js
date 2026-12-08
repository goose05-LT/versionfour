// Where the how-to lives, for anything that has one.
//
// Pure. No database, no network.
//
// A link that points nowhere is worse than no link, because somebody at 2am
// trusts it and then has to work out for themselves that it was never going
// to help. So the rules about what each kind has to carry live here, tested,
// rather than only in a CHECK constraint that surfaces as a 500.

export const SUBJECTS = [
  'standard',
  'plan_feature',
  'system',
  // A document says which standard or process it supports. Being filed by
  // technology domain says roughly what it is about, which is not the same
  // thing as saying what it is the evidence for.
  'document',
  'process_template',
  'process_template_step',
  'onboarding_template_step',
  'client',
  // Assets last, and latest: this was the gap Glyn parked on 03/12/2026
  // with "lets circle back on the linking until we have built a few more
  // things". A certificate that nobody can point at its renewal process
  // is a row with an expiry date on it and no way to act.
  'asset',
];

// What each kind points at, and what it is called on screen. The order is
// the order the picker offers them: the two that stay inside VersionFour
// first, because a link that cannot rot beats one that can.
export const KINDS = [
  { key: 'process', label: 'A process here', needs: 'processTemplateId' },
  { key: 'standard', label: 'A standard here', needs: 'standardId' },
  { key: 'document', label: 'A document here', needs: 'documentId', orUrl: true },
  { key: 'kb', label: 'A Halo KB article', needs: 'url' },
  // Like a document: a system in here, or an address for one that is
  // not in the list. It was address only until 02/12/2026, because
  // subject_links had no system_id to point with.
  { key: 'system', label: 'A system here', needs: 'systemId', orUrl: true },
  { key: 'url', label: 'Somewhere else', needs: 'url' },
];

const BY_KIND = new Map(KINDS.map((k) => [k.key, k]));

export function kindLabel(kind) {
  return BY_KIND.get(kind)?.label ?? kind;
}

function trimmed(value) {
  if (typeof value !== 'string') return null;
  const out = value.trim();
  return out === '' ? null : out;
}

// A url we are willing to put in front of somebody. Anything that is not
// http or https is refused rather than rendered: `javascript:` in a link
// label is the oldest trick there is, and this one is clicked by a
// technician who assumes the application checked.
export function cleanUrl(value) {
  const raw = trimmed(value);
  if (raw === null) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return parsed.toString();
}

// What a link would be, or why it cannot be one. Returns { ok, link } or
// { ok: false, error }, because the caller is a route and the person on the
// other end needs a sentence rather than a constraint name.
export function validateLink(subjectType, data = {}) {
  if (!SUBJECTS.includes(subjectType)) {
    return { ok: false, error: 'not a thing that can carry a link' };
  }

  const spec = BY_KIND.get(data.kind);
  if (!spec) {
    return { ok: false, error: `kind must be one of ${KINDS.map((k) => k.key).join(', ')}` };
  }

  const label = trimmed(data.label);
  if (label === null) {
    return { ok: false, error: 'a link needs a label, in our words rather than the target\'s' };
  }

  const url = cleanUrl(data.url);
  if (data.url && url === null) {
    return { ok: false, error: 'that is not an http or https address' };
  }

  const link = {
    subjectType,
    kind: spec.key,
    label,
    url,
    processTemplateId: spec.key === 'process' ? (data.processTemplateId ?? null) : null,
    standardId: spec.key === 'standard' ? (data.standardId ?? null) : null,
    documentId: spec.key === 'document' ? (data.documentId ?? null) : null,
    systemId: spec.key === 'system' ? (data.systemId ?? null) : null,
    position: Number.isFinite(Number(data.position)) ? Number(data.position) : 0,
  };

  if (spec.needs === 'url' && !link.url) {
    return { ok: false, error: `${spec.label} needs an address` };
  }
  if (spec.needs === 'processTemplateId' && !link.processTemplateId) {
    return { ok: false, error: 'choose the process it points at' };
  }
  if (spec.needs === 'standardId' && !link.standardId) {
    return { ok: false, error: 'choose the standard it points at' };
  }
  if (spec.needs === 'documentId' && !link.documentId && !link.url) {
    return { ok: false, error: 'choose the document it points at, or give an address' };
  }
  if (spec.needs === 'systemId' && !link.systemId && !link.url) {
    return { ok: false, error: 'choose the system it points at, or give an address' };
  }

  return { ok: true, link };
}

// What a link says it is, for a screen. Never the raw kind, and never a
// bare url: a list of six identical addresses answers nothing.
export function describeLink(link) {
  if (!link) return '';
  const where = link.processName ?? link.standardTitle ?? link.documentTitle
    ?? link.systemName;
  if (where) return `${link.label} (${where})`;
  if (link.url) return `${link.label} (${link.url.replace(/^https?:\/\//, '').split('/')[0]})`;
  return link.label;
}

// Grouped the way the screen draws them, in a stable order so nobody has to
// wonder why it moved.
export function groupLinks(links = []) {
  const order = KINDS.map((k) => k.key);
  return [...links]
    .filter((link) => link && !link.deletedAt)
    .sort((a, b) => (order.indexOf(a.kind) - order.indexOf(b.kind))
      || (a.position ?? 0) - (b.position ?? 0)
      || String(a.label).localeCompare(String(b.label)));
}

// A subject with no links is not a subject that needs none, and the two are
// drawn differently.
export function describeCoverage(links = []) {
  const live = groupLinks(links);
  if (!live.length) return 'Nothing says how, or where it is written down';
  const kinds = new Set(live.map((l) => l.kind));
  const inside = live.filter((l) => l.kind === 'process' || l.kind === 'standard'
    || l.documentId || l.systemId).length;
  return `${live.length} link${live.length === 1 ? '' : 's'}, ${inside} of them to something in here, across ${kinds.size} kind${kinds.size === 1 ? '' : 's'}`;
}
