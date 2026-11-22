# VersionFour: build phases

What to build, in order, and how you know a phase is finished.

A phase is done when the thing works end to end in production and somebody
has looked at it. Not when the code exists. Runway's nightly sync exposed a
real data-loss bug within sixty seconds of going live, after a preview screen
had said nothing would change, so "the tests pass" is not the bar.

---

## Phase 0: Foundation: DONE 19/11/2026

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

## Phase 1: Sign in, and the audit log: DONE 19/11/2026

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

## Phase 2: The client list: DONE 19/11/2026

Done. 65 clients and 193 sites live in production, imported from Halo and
checked by Glyn. Sites were added to this phase because a client has many
of them and documentation hangs off a site as often as off a client.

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

## Phase 3: Assets, and the asset type map: DONE 20/11/2026

Asked for by Glyn on 19/11/2026 and agreed on 20/11/2026, which pushed
every later phase down a number. See `docs/ASSETS.md` for the design.

**7,939 assets imported for the 65 managed clients**, every one placed at a
site, 4,629 of them already carrying a Ninja id. 59 Halo types recorded,
with a suggestion against each one that is not deliberately left alone.

The short version: Halo has 11,717 assets across 59 asset types, and those
types carry three different naming conventions, several duplicates
(`NMS_ROUTER` and `Router` both exist) and fifteen entries that are not
devices at all. VersionFour owns its own asset types and every connector
maps into them, which is the same shape as the client spine one level down.

- `asset_types`, Lindentech's own list, with a `kind` of device, record or
  service. Editable, because the right list is a business decision
- `asset_type_mappings`, one row per vendor type, so Ninja and Unifi map
  into the same list later without touching the assets themselves
- The assets, carrying both the vendor's type and the VersionFour one, so a
  wrong mapping is visible and reversible rather than baked in at import
- **No silent auto-mapping. A person confirms every type**, the same rule
  phase 4 sets for identity, for the same reason
- **An unmapped type still imports** and says so. An unmapped Halo type with
  400 assets behind it is the most interesting row on the screen
- Filtered by client, because `GET /Asset` caps `page_size` at 50 and
  `client_id` filters server side. 65 clients of a few pages each, not 235
  pages of everything

**Done when:** a client page shows its devices under Lindentech's own type
names, and every unmapped Halo type is on a list somebody has to deal with.

**Why it goes before identity:** assets already carry `ninjarmm_id`,
`auvik_device_id` and `datto_id`, so the identity phase inherits a populated
join rather than starting from names.

---

## Phase 4: Documentation, processes and checklists: PART DONE 20/11/2026

Asked for by Glyn on 20/11/2026, and it reshapes what phase 5 was going to
be. **Proposed, not agreed.**

Assets turned out to be the wrong home for several things Halo keeps as
assets. `Workstation Setup`, `New User Setup` and `Disable User Process` are
processes, not hardware, and Lindentech intends to delete them in Halo.
VersionFour grows its own section for them rather than inheriting somebody
else's filing.

Four content types, and the relationships between them are the hard part:

- **Client documentation.** Free-form records against a client, which is the
  ITGlue replacement proper
- **Network information.** VLANs, subnets, wifi. **Either pulled live from
  Unifi or typed by hand**, and the screen must always say which. A VLAN
  somebody typed and a VLAN Unifi reported are different facts with
  different trust, and a documentation platform that renders them the same
  is lying by omission
- **Processes.** What people follow. A process has steps and an owner
- **Checklists.** What somebody ticks off while doing a process

### The part worth getting right: universal with client exceptions

Lindentech sets a standard process once. A client either follows it, adds to
it, or overrides a step. That is inheritance, and inheritance is where this
kind of feature usually goes wrong:

- A client screen must show **what is standard, what is overridden here and
  what is extra here**, distinguishable at a glance. Flattening them into
  one list loses the only thing that matters
- Changing the universal process has to be **visible on every client that
  inherits it**, and must not silently change one that overrode that step
- An override is a **decision with a reason and an author**, not a divergence
  nobody can explain later

This is the same rule as hand-written beating imported, one level up.

**Done when:** a technician follows a client's new user process in
VersionFour, and can see which steps are Lindentech standard and which that
client does differently.

### What is built, 20/11/2026

Processes and checklists, with the inheritance working against real clients.
A client that follows the standard exactly stores nothing, so an edit to a
standard step reaches everybody who inherits it and leaves alone anybody who
already decided otherwise. Verified rather than assumed: three real clients
adopted one process, two inherited a later edit to its wording and the third
kept its override.

Every difference carries a reason and who decided. A removed step still
shows, struck through, because deliberately not doing something is worth
seeing and is not the same as the step never having existed. A checklist run
snapshots its steps when it starts, so a template edited halfway through
does not change what somebody already ticked or add a step they never saw,
and skipping needs a reason the way an override does.

Before an edit to a standard step, the screen says how many clients inherit
it and how many have already decided otherwise. The consequence is visible
before the change, not discovered after it.

**Still to build in this phase:** technology domains, client documentation,
and network information including whether a VLAN was pulled from Unifi or
typed by hand.

### Technology domains, added 21/11/2026

The fourteen technology domains from the assessment are how documentation
gets filed, not only how standards get grouped. They therefore go in **before
client documentation**, because a document filed without a domain has to be
refiled by hand later, and later means every document anybody has written by
then. See `docs/STANDARDS.md` for the list.

---

## Phase 5: Standards, plans and onboarding: BUILT 21/11/2026

Asked for by Glyn on 21/11/2026, from the Bourkes Real Estate assessment,
and built the same day. See `docs/STANDARDS.md` for the design, the maths and
the open questions. It pushes identity and the documentation core down a
number; phase 8 keeps its number because it is already built.

It grew two more parts on the same day, both asked for by Glyn and both the
same shape as the standards: **plans with a licensing-style matrix**, and
**client onboarding with roles and a completion report**. They are in this
phase rather than their own because a plan inclusion is evidence for a
standard and an onboarding step points at one, so building them apart would
have meant building the join twice.

Lindentech assesses a client against its gold standard today and the output
is a PDF. The assessment is good. The format is the problem: it cannot be
searched, it cannot be trended, and the recommendations inside it have to be
retyped before anybody can quote them.

- **The standards library**, universal, editable, per tenant. A standard
  carries the **why** in our words, the **how to assess** naming the system
  the evidence lives in, a **link to a KB article or a process**, and a
  **weight**
- **Client level exceptions**, the same inheritance already built for
  processes. Exclude or override, with a reason and an author
- **The assessment**, one per client per point in time, snapshotting the
  standard as it was on the day so editing it in January does not rewrite
  what November said
- **Two numbers, never one.** The alignment score, and how much of the
  standard was actually assessed. Bourkes reads 56.3% aligned on 26%
  assessed, and a product that shows only the first is lying by omission
- **Initiatives**, raised from a finding and carrying it, so the work is
  quotable without reopening the PDF. The Quotory connector is later and
  separate

**What is wrong with the current score, and this is verified rather than
assumed:** the overall figure is the mean of the scored domain percentages,
not of the items. On Bourkes, a domain assessed on two items carries the same
quarter of the headline as one assessed on nine. Weighting fixes it.

**Why it goes here rather than after the connectors:** it needs clients,
sites, assets and processes, and all four exist. The live evidence makes some
items answer themselves later, and the standard already names where to look,
so phase 9 improves this feature rather than being a prerequisite for it.

**Done when:** Bourkes Real Estate is assessed in VersionFour instead of in
the PDF tool, the score matches what a person would defend, and the server
refresh is an initiative somebody can quote from.

### Plans, and the matrix

A technician on a ticket needs one question answered quickly: does this
client get this. Inclusions down the side, plans across the top, yes, no,
optional or add-on in each cell with a detail line.

- **A blank cell is undecided, and undecided is never a cross.** The grid
  counts the undecided cells, because an unfinished matrix that looks
  finished is worse than an obviously unfinished one
- **An inclusion can name the standard it is evidence for.** A client on a
  plan that includes MFA gets a suggestion at their next assessment, with
  the plan named as the reason. A suggestion, not a rating: a plan says what
  was sold, not what is switched on

### Onboarding

- Roles rather than names, and a step with nobody against it is counted
  separately rather than hiding
- The run snapshots its steps, so a template edit cannot change what somebody
  already signed off
- Pending, done, skipped and blocked. Skipping and blocking need a reason
- **Complete means every required step is settled, not every box ticked**, and
  finishing is a statement somebody makes rather than a side effect
- The completion report's useful part is what was deliberately not done and
  why, because that is the question somebody asks in six months

### What is built, 21/11/2026

Migrations 010 to 013. 51 new pure domain tests, 349 in the suite, all
passing. Verified against three real clients and then every row of demo data
deleted.

The scoring reproduces the Bourkes report exactly, which is the test that
matters: satisfactory 3, needs attention 1, at risk 0, divided by three times
the scored items. Network's 17 of 27 is the 62.96% printed on the PDF, and
the other three domains verify the same way.

**The overall figure on the report does not work that way.** 56.3% is the
mean of the four scored domain percentages, not of the items, so Identity
and Access Management carries a quarter of the headline on two items while
Network carries the same quarter on nine. VersionFour weights across the
items instead and keeps `meanOfDomains` beside it so the two can be compared
rather than argued about.

**Two numbers, never one.** Bourkes reads 56.3% aligned on 26% assessed.
Not assessed lowers coverage and leaves the score alone; not applicable
leaves the standard out of the sum entirely and does not lower coverage. An
assessment nobody has started has no score rather than zero.

**Still to build in this phase:** the other 79 standards, which are in the
assessment tool rather than written down here, and the Quotory hook on an
initiative.

---

## Phase 6: Identity across systems: NOT STARTED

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

## Phase 7: The documentation core, search and versions: NOT STARTED

The actual ITGlue replacement.

- Document types, structured records, header columns plus a JSONB body
- Version history, because the question is always what it said last week
- Search that works across clients for a person entitled to see them
- **Hand-written content never silently overwritten by an import.** A
  disagreement raises a conflict for a person

**Done when:** a technician writes a runbook here instead of in ITGlue
because it is faster, not because they were told to.

---

## Phase 9: Live infrastructure: NOT STARTED

The part that makes this better than ITGlue rather than merely a copy of it.

- Devices from NinjaRMM
- Networks, wifi and security from Unifi
- Organisations, networks and appliances from Meraki
- Every record stamped with when it was fetched, shown on screen

**Read-only.** VersionFour documents infrastructure; it does not change it.

**Done when:** a client page shows real devices, and a stale page says it is
stale rather than looking fresh.

---

## Phase 8: Scheduled sync: DONE 19/11/2026, built early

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

## Phase 10: ITGlue migration: NOT STARTED

`itglue_id` is already populated on Halo clients, so the join is an id rather
than a name match. That is worth a great deal and is the reason this phase is
tractable at all.

---

## Phase 11: Credentials and secrets: NOT STARTED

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

## Where this is up to, 21/11/2026

| Phase | State |
|---|---|
| 0 Foundation | Done, deployed |
| 1 Sign in and audit log | Done, real Entra sign in and a real refusal, both audited |
| 2 Client list and sites | Done, 65 clients and 193 sites live |
| 3 Assets and the type map | Done. Deployed 21/11/2026. 7,939 assets locally, none in production yet |
| 4 Documentation, processes, checklists | Processes and checklists done and deployed. Technology domains, documents and network information not started |
| 5 Standards, plans and onboarding | Built and deployed 21/11/2026. The Cyber-First matrix is live: 7 plans, 42 inclusions, 150 cells. 31 of 109 standards written down |
| 6 Identity across systems | Not started |
| 7 Documentation core, search, versions | Not started |
| 8 Scheduled sync | Done, built early, off in production until switched on |
| 9 Live infrastructure | Not started |
| 10 ITGlue migration | Not started |
| 11 Credentials | Not started |

Phase 8 was built out of order because Glyn asked for the import to run on a
schedule. Its own rule was still honoured: a real run was applied and looked
at first, and it is off in production until somebody turns it on. It keeps
its number through the 21/11/2026 renumber because it is already built and
moving a finished phase helps nobody.

**Production has every phase that is built.** The content is a different
question, and the honest list as at 21/11/2026 is: clients, sites, asset
types, technology domains, standards and the Cyber-First plan matrix are up
there; **7,939 assets are not**, because they were imported into a local
database and the import has to be run against production the same
preview-then-apply way; and nobody has written a process, an onboarding
template or an assessment yet.


### Deployed 22/11/2026

Migration 021 applied on boot: teams, systems, who is accountable and who is
responsible, and a team, account manager and TAM on every client.

The one that needed care was turning `onboarding_roles` into `teams`. It
keeps the same ids, so the onboarding steps that point at them keep pointing
at the same rows, and the old table is dropped. Safe because production had
the same six seeded rows and no onboarding steps at all, which was checked
rather than assumed.

**Teams and systems arrive populated**, because the migration seeds them.
Responsibilities and client ownership start empty, so for once there is
nothing to copy up.

---

### Deployed again 21/11/2026, afternoon

Migrations 014 to 020 applied on boot. Everything the Plans screen grew
through the day is live: inclusion detail, plan groups, the staircase,
client overrides, the CSV import, the Halo agreement mapping, the Quoted
project value and the light and dark picker.

**The matrix went up separately, and that is the lesson.** 7 plans, 42
inclusions, 150 cells, 4 bands, 49 group links and 2 Halo agreement mappings
were entered against the local database in a day, and a deploy carries files
and not rows. The same gap as the assets: the code arrives, the content does
not.

So it was copied with `scripts/copy-plans-to-production.mjs`, behind a
firewall rule opened and closed by hand, and Glyn confirmed the matrix on the
live site. See `docs/AZURE.md` for the procedure and for the two one-line
traps that cost an hour: the flag is `--name` and not `--rule-name`, and on
Windows Node cannot spawn `az.cmd` directly.

**Plans is now the first screen somebody can use for real work.** It is also
the first content that exists in production and not only on a laptop.

### Deployed 21/11/2026

Phases 3, 4 and 5 went to Azure from commit `841a821`. Seven migrations
applied on boot, 007 through 013, and the log is the witness:

```
[migrate] applied 007_assets.sql in 187ms
[migrate] applied 008_excluded_types.sql in 76ms
[migrate] applied 009_processes.sql in 193ms
[migrate] applied 010_standards.sql in 210ms
[migrate] applied 011_standards_seed.sql in 62ms
[migrate] applied 012_plans.sql in 192ms
[migrate] applied 013_onboarding.sql in 160ms
[boot] seeded 35 asset types
```

**The code is deployed. Most of the data is not, and the two are different.**
Production has the schema, the 35 asset types, the 14 technology domains and
the 31 standards, because those are seeded by a migration. It has **no
assets**, because the 7,939 sitting locally were imported into a local
database and a deploy does not carry rows. Production's asset import has to
be run against production, from the Import screen, the same preview-then-
apply way it was run locally.

The sign in also hit the gotcha this file already records: `AADSTS70043` at
the six hour conditional access cap, with `az account show` reading happily
from the cache while every real call failed. `az logout` then a fresh login
fixed it, and a real API call rather than `az account show` is what proved
it.

---

## Open questions for Glyn

- ~~Which top levels get imported.~~ Closed 19/11/2026: 482 and 722. See
  `docs/HALO_CLIENTS.md`
- **Whether phase 3 is assets, which pushes everything after it down a
  number.** Proposed 19/11/2026, not yet agreed
- **Whether the proposed asset type list is right.** See `docs/ASSETS.md`.
  `MAC` against `Macbook`, `ProjectService`, `Security Products` and
  `Sim Cards` need somebody who knows what Lindentech puts in them
- ~~Whether VersionFour signs in against the **same Lindentech Entra tenant**
  as Runway.~~ Closed 19/11/2026: yes. Every Lindentech subscription sits in
  tenant `b431d9eb-f158-4a6a-a09d-dab4f79db809`, so there was never a second
  one to choose. See `docs/AZURE.md`
- ~~The three technology domain overlaps.~~ Closed 21/11/2026. MFA and
  Conditional Access go to Security, which was Glyn's call. Lifecycle stays
  with the domain that manages the device. Business Collaboration Platform
  is the platform, and the identity question filed under it is renamed
  Identity source of truth and stays in Identity. Each boundary is written
  into the domain's own description. See `docs/STANDARDS.md`
- **Whether an At Risk item caps its domain.** Six satisfactory and one at
  risk currently reads as 85%, and a missing UPS on the only host running
  the domain controller is not an 85% kind of problem
- **The other 79 standards.** Thirty-one are written down, every one that
  appears on the Bourkes report. The rest are still only in the assessment
  tool
- **Whether a client sees their own alignment score.** It changes the tone of
  every comment written against it
- Whether Meraki is phase 6 or later. It was named alongside Unifi, but
  Lindentech's Meraki footprint may be small enough to defer
- Whether client entitlement is per-person from day one, or everybody sees
  every client until there is a reason not to. The audit log works either
  way; the access check does not
