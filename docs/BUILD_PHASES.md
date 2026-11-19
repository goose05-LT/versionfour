# VersionFour: build phases

What to build, in order, and how you know a phase is finished.

A phase is done when the thing works end to end in production and somebody
has looked at it. Not when the code exists. Runway's nightly sync exposed a
real data-loss bug within sixty seconds of going live, after a preview screen
had said nothing would change, so "the tests pass" is not the bar.

---

## Phase 0: Foundation

The pipe, with nothing in it.

- Express, `pg`, `config.js`, `db.js`, `migrate.js`, `secretbox.js`
- Migrations run on boot, before `app.listen()`, and refuse to start if an
  applied file changed on disk
- `/healthz`
- `node --test` and `npm run check` wired up
- Deployed to Azure and reachable

**Done when:** the deployed `/healthz` returns ok and the log shows
migrations applied on boot. Nothing is visible to a user yet, and that is
correct.

---

## Phase 1: Sign in, and the audit log

- Entra OIDC with **certificate client assertion**, not a client secret
- Server side sessions in Postgres
- Administrator pre-created users, **no just-in-time provisioning**
- TOTP for the password break-glass path
- **The `audit_log` table, recording reads as well as writes**

The audit log is in this phase on purpose, not bolted on at the end. Adding
it later means going back through every read path in the application and
hoping none were missed. It also means the first months of real use have no
trail, which is exactly the period somebody will later want to ask about.

**Done when:** Glyn signs in with his Lindentech account, a Lindentech
account that was not pre-created is refused, and both attempts are in the
audit log.

---

## Phase 2: The client list

**This is the current piece of work.** Everything else below is context so
that phase 2 is built in a way the rest can stand on.

- The Halo connector, through the standard seam, against the REST API
- `connector_credentials` with the key encrypted at rest
- **The import filter as a pure domain module** with its own tests: top
  level, status, and whatever else is decided. See `docs/HALO_CLIENTS.md`
  for the real fields and the proposed defaults
- A `clients` table carrying `halo_id`, the external ids Halo already holds
  (`itglue_id`, `xeroid`, `accountsid`), and `last_synced_at`
- **A preview screen before the first apply.** This is a Runway lesson worth
  carrying over: show what would change, let a person look at it, then
  apply. It is also the only honest way to tune an import filter against
  1,501 rows
- The client list screen, with the filters visible and changeable
- Lifecycle: **inactive in Halo becomes inactive here**. Archive is a human
  action. Delete is a separate confirmed action, available only once a
  client is fully offboarded

**Deliberately not in this phase:** documents, assets, passwords, Ninja,
Unifi, Meraki. A client list that also does three other things is not a
client list, and this one has to be right because everything hangs off it.

**Done when:** Glyn opens VersionFour and sees the clients Lindentech
actually looks after, with nothing in the list he would have to ignore.

---

## Phase 3: Identity across systems

The hard problem, and it deserves its own phase rather than being smuggled
into a connector.

A client exists in Halo as a client, in Ninja as an organisation, in Unifi as
a site under a console, and in Meraki as an organisation with networks. The
names do not match. They will never fully match.

- Suggested links, scored, with the reasoning shown
- **A person confirms every link.** No silent auto-matching on a name, ever
- **Unmatched is visible, not hidden.** A Ninja organisation nobody has
  linked is the most interesting row on the screen, because it is either a
  client missing from VersionFour or a system nobody is watching

**Done when:** every imported client shows which external systems it is
linked to, and every unlinked thing in those systems is on a list somebody
has to deal with.

---

## Phase 4: The documentation core

The actual ITGlue replacement.

- Document types, structured records, header columns plus a JSONB body
- Version history, because the question is always what it said last week
- Search that works across clients for a person entitled to see them
- **Hand-written content never silently overwritten by an import.** A
  disagreement raises a conflict for a person

**Done when:** a technician writes a runbook here instead of in ITGlue
because it is faster, not because they were told to.

---

## Phase 5: Live infrastructure

The part that makes this better than ITGlue rather than merely a copy of it.

- Devices from NinjaRMM
- Networks, wifi and security from Unifi
- Organisations, networks and appliances from Meraki
- Every record stamped with when it was fetched, shown on screen

**Read-only.** VersionFour documents infrastructure; it does not change it.

**Done when:** a client page shows real devices, and a stale page says it is
stale rather than looking fresh.

---

## Phase 6: Scheduled sync

Everything above is a button until here.

The rule, carried straight over from Runway: **nothing goes on a timer until
a real run has been applied and looked at by a person.** A schedule is the
wrong thing to debug a new connector through. It runs when nobody is
watching, it fails where nobody sees, and the first evidence is
documentation that has been wrong for a fortnight.

When it does get built, four properties are not optional:

- **The database enforces once per day, not the code.** App Service overlaps
  instances during a deploy, so "there is only one worker" is false at
  exactly the moment it matters
- **A missed window runs late rather than skipping the day**
- **Every run writes a row, including the failures.** At 3am the row is the
  only witness
- **The off switch defaults to on in production** and is turned off in the
  local `.env`, because a setting that must be remembered in production is a
  setting that will be forgotten

---

## Phase 7: ITGlue migration

`itglue_id` is already populated on Halo clients, so the join is an id rather
than a name match. That is worth a great deal and is the reason this phase is
tractable at all.

---

## Phase 8: Credentials and secrets

Last, and the one phase that cannot be hurried.

Be honest about the consequence: **ITGlue cannot be switched off until this
exists**, because its password manager is the part people use every day. So
this is not optional, it is deferred, and the two are different.

This phase starts with a decision, not a build: whether client credentials
belong in VersionFour at all, or in a dedicated vault that VersionFour links
to. Building a password field because it is easy, and hardening it
afterwards, is how this product becomes the worst security incident
Lindentech has had.

Whatever is decided, it needs its own encryption key, an audit entry on every
reveal, a break-glass path, and a threat model written down before any code.

---

## Open questions for Glyn

- Which top levels get imported. Proposal in `docs/HALO_CLIENTS.md`
- ~~Whether VersionFour signs in against the **same Lindentech Entra tenant**
  as Runway.~~ Closed 19/11/2026: yes. Every Lindentech subscription sits in
  tenant `b431d9eb-f158-4a6a-a09d-dab4f79db809`, so there was never a second
  one to choose. See `docs/AZURE.md`
- Whether Meraki is phase 5 or later. It was named alongside Unifi, but
  Lindentech's Meraki footprint may be small enough to defer
- Whether client entitlement is per-person from day one, or everybody sees
  every client until there is a reason not to. The audit log works either
  way; the access check does not
