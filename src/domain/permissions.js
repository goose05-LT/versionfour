// What an access level is made of.
//
// Glyn, 09/12/2026: "I think we will have other roles that determine
// permissions around what they can add, edit or view or delete in this
// platform."
//
// One flag, `admin`, decided everything until now, and it was checked in
// 148 places. That is not a permission model, it is a door with one key,
// and the person who needs to read a runbook at 2am was being handed the
// same key as the person who can paste a Ninja API token.
//
// A permission is `area:verb`. The areas are named for what somebody sees
// on screen rather than for the folder the code lives in, because the
// person ticking these boxes is an administrator at an MSP, not somebody
// reading our router mounts.
//
// Each area carries the verbs it actually has, and a test asserts that
// this list and the routes agree in both directions. A tick that gates
// nothing is worse than a missing tick: the first is a lie the reader
// cannot check, the second is a gap somebody runs into and reports.
//
// Pure on purpose: no database, no Express. The hard part of a permission
// model is not storing it, it is being certain what the answer is, and
// that is the part worth testing without mocks.

export const VERBS = Object.freeze(['view', 'add', 'edit', 'delete', 'setup']);

export const VERB_WORDS = Object.freeze({
  view: 'See it',
  add: 'Create one',
  edit: 'Change one',
  delete: 'Remove one',
  // The fifth verb, which was not in the original four and had to be.
  // Every area turned out to have two different jobs in it: working with
  // the records, and defining what a record of that kind even is. Asset
  // types, process templates, import filters, the list of roles. Letting
  // somebody write an asset is routine. Letting them invent a new asset
  // type, or change which Halo clients get imported, is not, and before
  // this they were the same decision.
  setup: 'Set it up',
});

const RECORD = Object.freeze(['view', 'add', 'edit', 'delete']);
const EVERYTHING = Object.freeze([...RECORD, 'setup']);

// Grouped the way the administrator screen draws them, so this order is
// the order on screen and there is one list rather than two that drift.
export const AREAS = Object.freeze([
  {
    key: 'clients', name: 'Clients', group: 'The documentation', verbs: EVERYTHING,
    blurb: 'The client record itself. Set it up covers which Halo clients are imported.',
  },
  {
    key: 'sites', name: 'Sites', group: 'The documentation', verbs: RECORD,
    blurb: 'The places a client works from, and what is written against each.',
  },
  {
    key: 'contacts', name: 'Contacts', group: 'The documentation', verbs: EVERYTHING,
    blurb: 'The people at a client.',
  },
  {
    key: 'assets', name: 'Assets', group: 'The documentation', verbs: EVERYTHING,
    blurb: 'Everything filed as an asset. Set it up covers the asset types and '
      + 'the fields on them.',
  },
  {
    key: 'networks', name: 'Networks', group: 'The documentation', verbs: RECORD,
    blurb: 'Network records: ranges, VLANs, what is plugged into what.',
  },
  {
    key: 'documents', name: 'Documents', group: 'The documentation', verbs: EVERYTHING,
    blurb: 'Written documentation. Set it up covers the review settings.',
  },
  {
    key: 'domains', name: 'Domains and hosting', group: 'The documentation',
    verbs: Object.freeze(['view', 'add', 'edit']),
    blurb: 'What is read from the registrar and the hosting panel.',
  },
  {
    key: 'security', name: 'Security', group: 'The documentation', verbs: EVERYTHING,
    blurb: 'What security is in place at a client, and which vendor records it came from.',
  },

  {
    key: 'processes', name: 'Processes', group: 'How we work', verbs: EVERYTHING,
    blurb: 'Running a process at a client. Set it up covers the templates.',
  },
  {
    key: 'standards', name: 'Standards', group: 'How we work', verbs: RECORD,
    blurb: 'The standards themselves.',
  },
  {
    key: 'assessments', name: 'Assessments', group: 'How we work', verbs: RECORD,
    blurb: 'Assessing a client against the standards, and the initiatives that come out of it.',
  },
  {
    key: 'plans', name: 'Plans', group: 'How we work', verbs: EVERYTHING,
    blurb: 'The managed services plans and what each one includes.',
  },
  {
    key: 'clientplans', name: "A client's plan", group: 'How we work', verbs: RECORD,
    blurb: 'Which plan a client is on, their inclusions and what was committed. '
      + 'Deliberately apart from Plans: being able to put a client on a plan is '
      + 'not the same as being able to invent one.',
  },
  {
    key: 'onboarding', name: 'Onboarding', group: 'How we work', verbs: Object.freeze(['view', 'add', 'edit', 'setup']),
    blurb: 'Onboarding runs. Set it up covers the templates they come from.',
  },
  {
    key: 'responsibilities', name: 'Responsibilities', group: 'How we work', verbs: EVERYTHING,
    blurb: 'Who is accountable for what. Set it up covers the teams, roles and systems '
      + 'those answers are chosen from.',
  },
  {
    key: 'links', name: 'Links between records', group: 'How we work',
    verbs: Object.freeze(['view', 'add', 'delete']),
    blurb: 'Joining one record to another.',
  },

  {
    key: 'integrations', name: 'Integrations', group: 'Setting it up',
    verbs: Object.freeze(['view', 'edit', 'setup']),
    blurb: 'Set it up is the credentials themselves, and change one is running an '
      + 'import or moving a schedule. Deliberately apart: one Ninja key reads every '
      + 'organisation, and running the import at four instead of three does not.',
  },
  {
    key: 'people', name: 'People', group: 'Setting it up', verbs: EVERYTHING,
    blurb: 'Who has an account, what they may do, and which clients they may see. '
      + 'Set it up covers the access levels themselves and the match to Halo agents.',
  },
  {
    key: 'platform', name: 'The platform itself', group: 'Setting it up',
    verbs: Object.freeze(['view', 'add']),
    blurb: 'The catalogue, and the audit log of who read what.',
  },
]);

const BY_AREA = new Map(AREAS.map((area) => [area.key, area]));

export const ALL = Object.freeze(
  AREAS.flatMap((area) => area.verbs.map((verb) => `${area.key}:${verb}`)),
);

const ALL_SET = new Set(ALL);

export function isPermission(key) {
  return ALL_SET.has(key);
}

export function areaOf(key) {
  return BY_AREA.get(String(key ?? '').split(':')[0]) ?? null;
}

// What a permission is called when somebody is told they have not got it,
// and on the screen where it is granted.
export function describe(key) {
  const [areaKey, verb] = String(key ?? '').split(':');
  const area = BY_AREA.get(areaKey);
  if (!area || !area.verbs.includes(verb)) return String(key ?? 'nothing');
  return `${VERB_WORDS[verb].toLowerCase()} under ${area.name}`;
}

// Keep only the permissions that exist, in a stable order, with no
// duplicates. A level is a set, and a set has no opinion about the order
// somebody ticked the boxes in.
export function clean(permissions = []) {
  const wanted = new Set(
    (Array.isArray(permissions) ? permissions : [])
      .map((key) => String(key ?? '').trim())
      .filter((key) => ALL_SET.has(key)),
  );
  return ALL.filter((key) => wanted.has(key));
}

// Anything in the list that is not a real permission, so a screen can be
// told which ticks were dropped rather than finding out months later that
// one of them never did anything.
export function unknown(permissions = []) {
  return (Array.isArray(permissions) ? permissions : [])
    .map((key) => String(key ?? '').trim())
    .filter((key) => key !== '' && !ALL_SET.has(key));
}

// The administrator level holds everything, and holds it in code rather
// than as eighty stored rows.
//
// If it were stored, adding an area next month would quietly leave every
// administrator without it, and that failure looks like a bug in the new
// feature rather than a gap in a permission set nobody thought to edit.
// Of the two ways to get this wrong, this is the recoverable one.
export const ADMIN_KEY = 'admin';

export function holds(level, permission) {
  if (!level || !ALL_SET.has(permission)) return false;
  if (level.key === ADMIN_KEY) return true;
  return Array.isArray(level.permissions) && level.permissions.includes(permission);
}

// Counted for a screen: "14 of 80" is more use than a wall of ticks, and
// "everything" is its own answer.
export function summarise(level) {
  if (!level) return { held: 0, total: ALL.length, everything: false };
  if (level.key === ADMIN_KEY) {
    return { held: ALL.length, total: ALL.length, everything: true };
  }
  const held = clean(level.permissions).length;
  return { held, total: ALL.length, everything: held === ALL.length };
}

// Ticking "create one" while leaving "see it" off makes a level that can
// create something it cannot then look at. That is not a security hole,
// it is a nonsense, and the screen should say so rather than saving it.
//
// Reported rather than corrected: silently turning on a box somebody did
// not tick is how a permission screen loses the reader's trust.
export function problems(permissions = []) {
  const held = new Set(clean(permissions));
  const found = [];
  for (const area of AREAS) {
    if (held.has(`${area.key}:view`)) continue;
    const others = area.verbs
      .filter((verb) => verb !== 'view' && held.has(`${area.key}:${verb}`));
    if (others.length === 0) continue;
    found.push(`${area.name}: ${others.join(', ')} without being able to see it`);
  }
  return found;
}

// What a Member could do before access levels existed, which is exactly
// every route that did not say requireAdmin on 09/12/2026.
//
// Written down rather than worked out, because "what changed when we
// turned this on" has to be answerable in a year, and the answer has to
// be nothing. The list was derived from the routes themselves and then
// checked against them by test, not typed from memory.
export const MEMBER_SEED = Object.freeze([
  'clients:view', 'clients:edit',
  'sites:view', 'sites:add', 'sites:edit', 'sites:delete',
  'contacts:view', 'contacts:add', 'contacts:edit', 'contacts:delete',
  'assets:view', 'assets:add', 'assets:edit', 'assets:delete',
  'networks:view', 'networks:add', 'networks:edit', 'networks:delete',
  'documents:view', 'documents:add', 'documents:edit', 'documents:delete',
  'security:view', 'security:add',
  'processes:view', 'processes:add', 'processes:edit',
  'standards:view',
  'assessments:view', 'assessments:add', 'assessments:edit', 'assessments:delete',
  'plans:view',
  'clientplans:view', 'clientplans:add', 'clientplans:edit', 'clientplans:delete',
  'onboarding:view', 'onboarding:add', 'onboarding:edit',
  'responsibilities:view', 'responsibilities:add', 'responsibilities:delete',
  'links:view',
]);
