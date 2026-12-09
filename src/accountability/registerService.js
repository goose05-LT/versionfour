// The RACI register for the whole firm, assembled for one person.
//
// Three reads and then the pure rules. The joining is here, the shaping is
// in domain/raci.js, and the SQL is in the store: the same split as the
// service record, for the same reason, which is that the interesting rules
// are the ones you want to test without a database.

import * as store from '../stores/accountabilityStore.js';
import {
  buildRegister, filterRegister, registerSummary, whoDirectory, forWho,
  identityOf, SUBJECT_KINDS,
} from '../domain/raci.js';
import {
  KINDS, KIND_MEANING, KIND_LETTER, RELATIONS,
} from '../domain/accountability.js';

export async function register(tenantId, user, { includeClients = false } = {}) {
  const [items, entries, roles, teams, allRoles, systems, positions] = await Promise.all([
    store.listRegisterItems(tenantId, { includeClients }),
    store.listAllResponsibilities(tenantId),
    user ? store.rolesHeldBy(tenantId, user.id) : [],
    store.listTeams(tenantId),
    store.listRoles(tenantId),
    store.listSystems(tenantId, { includeRetired: false }),
    user
      ? store.positionsHeldBy(tenantId, user.id)
      : { managesClients: [], tamClients: [], ownsSystems: [] },
  ]);

  const identity = identityOf(user, { roles, ...positions });
  const rows = buildRegister({ items, entries, identity });

  return {
    rows,
    summary: registerSummary(rows),
    who: whoDirectory(rows),
    // What the person asking is, so the screen can say "you hold two
    // roles and are in Service Desk" rather than leaving Mine unexplained.
    me: {
      userId: identity.userId,
      teamId: identity.teamId,
      roles: roles.map((r) => ({ id: r.roleId, name: r.roleName })),
      teamName: teams.find((t) => String(t.id) === identity.teamId)?.name ?? null,
      // The other two ways a row can be this person's. Counts rather
      // than the client names, because the sentence above the table is
      // "you manage four clients", and which four is the client list's
      // question and is narrowed by entitlement there.
      managesClients: positions.managesClients.length,
      tamClients: positions.tamClients.length,
      ownsSystems: positions.ownsSystems.length,
    },
    kinds: KINDS.map((key) => ({
      key, letter: KIND_LETTER[key], meaning: KIND_MEANING[key],
    })),
    subjectKinds: SUBJECT_KINDS,
    // The parties a filter can pick from, whether or not they are named on
    // anything yet. A team with nothing against it is a real answer and
    // should be pickable, not invisible.
    parties: [
      ...teams.map((t) => ({ who: `team:${t.id}`, name: t.name, whoKind: 'team' })),
      ...allRoles.map((r) => ({ who: `role:${r.id}`, name: r.name, whoKind: 'role' })),
      ...RELATIONS.map((r) => ({
        who: `relation:${r.key}`, name: r.name, whoKind: 'position',
      })),
      // Retired systems are left out of the filter rather than hidden
      // from the table: an old row that still names one keeps saying so,
      // and only the menu of things to pick stops offering it.
      ...systems.map((s) => ({
        who: `system:${s.id}`, name: `Owner of ${s.name}`, whoKind: 'system',
      })),
    ],
    // What a position actually resolves to, so the screen can explain
    // itself rather than printing a slot name nobody recognises.
    relations: RELATIONS,
    includeClients,
  };
}

// The same register read from one party's end, for the page somebody lands
// on when they click a name.
export async function forParty(tenantId, user, who, options = {}) {
  const built = await register(tenantId, user, options);
  return { ...forWho(built.rows, who), kinds: built.kinds };
}

export { filterRegister };
