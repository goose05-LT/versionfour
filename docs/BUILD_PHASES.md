# VersionFour: build stages

What to build, in what order, and how you know a thing is finished.

## How to read this

**Six stages**, each a block of work that is worth something on its own. The
old phase numbers are kept inside them, because they are what the commit
messages and the deploy notes refer to and renaming history helps nobody.

**A stage is done when the thing works end to end in production and somebody
has looked at it.** Not when the code exists. Runway's nightly sync exposed a
real data-loss bug within sixty seconds of going live, after a preview screen
had said nothing would change, so "the tests pass" is not the bar.

**Code and content are tracked separately, and they are not the same thing.**
A deploy carries files. It does not carry rows. This has caught us twice
already: the assets and the plan matrix both existed on a laptop while the
screens that display them were live and empty. So every stage below says what
is built and, separately, what is actually in it.

---

## Where we are today, 22/11/2026

| Stage | | Code | Content |
|---|---|---|---|
| 1 | The spine | Done, deployed | Clients and sites real. **Assets still local only** |
| 2 | The way Lindentech works | Done, deployed | **Plans nearly there. The rest is empty** |
| 3 | The client page | Done, deployed 22/11/2026 | Nothing written yet |
| 4 | Judgement and the client roadmap | Part built | Nothing assessed yet |
| 5 | Live truth from the systems | Not started | |
| 6 | Switching ITGlue off | Not started | |

**You are in stage 2, and the work left in it is mostly yours rather than
mine.** The screens are built. What they need now is Lindentech's actual
content: the rest of the standards, the processes written down, an onboarding
template, and the last of the plan detail.

**Stage 3 is live as of 22/11/2026.** Open a client and everything about them
is down the left: plan, standards, documents, networks, processes, assets,
sites, onboarding and roadmap. Every section is honestly empty, which is the
point and also the job.

**Stage 4 is further along than it looks.** The assessment engine is built,
tested against the Bourkes numbers and deployed. Nobody has run one. The
recommendations and roadmap part of it is new and is not built.

---

## Stage 1: The spine

**Done. In production.** Phases 0, 1, 2, 3 and 8.

Everything else in this document hangs off these four tables, which is why
they came first and why they were allowed to take their time.

- **Phase 0, foundation.** Express, `pg`, `config.js`, `db.js`, `migrate.js`,
  `secretbox.js`. Migrations run on boot, before `app.listen()`, and refuse
  to start if an applied file changed on disk
- **Phase 1, sign in and the audit log.** Entra OIDC with a certificate
  client assertion, server side sessions, administrator pre-created users and
  no just-in-time provisioning, TOTP on the password break-glass path. **The
  audit log records reads as well as writes**, and it went in here rather
  than at the end on purpose: adding it later means walking every read path
  and hoping none were missed, and it means the first months of real use have
  no trail
- **Phase 2, clients and sites.** 65 clients and 193 sites live, imported
  from Halo through the connector seam and checked by a person. The import
  filter is a pure domain module with its own tests, and nothing applies
  before a preview screen has shown what would change
- **Phase 3, assets and the type map.** VersionFour owns its own asset types
  and every connector maps into them. No silent auto-mapping: a person
  confirms every type, and an unmapped type still imports and says so
- **Phase 8, scheduled sync.** Built early because it was asked for. Its own
  rule was still honoured: a real run was applied and looked at first. The
  database enforces once per day rather than the code, a missed window runs
  late rather than skipping, every run writes a row including the failures,
  and **it is off in production until somebody turns it on**. Split on
  23/11/2026 into one schedule per import: clients, assets and agents each
  have their own, their own run history and their own connector check,
  because they change on different rhythms. The new ones default to off

**The one gap: 7,939 assets are sitting in a local database and not in
production.** The import has to be run against production from the Import
screen, the same preview-then-apply way it was run locally. Deferred by Glyn
on 21/11/2026, not forgotten.

---

## Stage 2: The way Lindentech works

**Built and deployed. Being filled in. This is where we are.**

Phases 4 and 5. Six features that are really one idea: Lindentech decides how
it works once, and a client either follows that or is a documented exception.

### What is built

- **Processes and checklists**, with inheritance. A client that follows the
  standard exactly stores nothing, so an edit to a standard step reaches
  everybody who inherits it and leaves alone anybody who already decided
  otherwise. Every difference carries a reason and an author. A removed step
  still shows, struck through, because deliberately not doing something is
  worth seeing. A checklist run snapshots its steps when it starts
- **The fourteen technology domains**, seeded, with their boundaries written
  into each description. They are how documentation gets filed, not only how
  standards get grouped, which is why they went in before any document did
- **The standards library.** A standard carries the **why** in our words, the
  **how to assess** naming the system the evidence lives in, a **link** to a
  KB article or a process, and a **weight**. Client level exceptions use the
  same inheritance as processes
- **Plans and the matrix.** Inclusions down the side, plans across the top.
  Ticks, crosses, optional, add-on, pay as you go and quoted project. Plan
  groups so current and legacy plans keep their own grids, the staircase sort
  so the ticks line up, client level overrides, CSV import, and the Halo
  agreement type and subtype mapping that applies a plan automatically.
  **A blank cell is undecided, and undecided is never a cross**
- **Client onboarding.** A template, a run that snapshots its steps, pending,
  done, skipped and blocked with a reason required for the last two, and a
  completion report whose useful part is what was deliberately not done and
  why. **Complete means every required step is settled, not every box ticked**
- **Teams, systems, accountable and responsible.** Exactly one accountable,
  enforced by the database rather than by the code, many responsible, and the
  system the work is actually done in named against it. On plan inclusions,
  standards, processes, process steps and onboarding steps. Clients carry a
  team, an account manager and a TAM, so people can filter to their own
  clients instead of all the noise
- **Teams and roles are different lists**, separated 23/11/2026. A team is a
  group of people, a role is a job somebody holds, and Technical Account
  Manager was never a team. Anything accountable can now be a team, a role
  or a person, and the screen says which. Both lists started empty because
  nothing referenced the seven seeded rows, so a guess would have been
  indistinguishable later from a decision. See `docs/NAVIGATION.md`
- **People carry a team too**, added 22/11/2026, set by hand or read from the
  agent record in HaloPSA, and the screen always says which. Halo's team
  names are mapped to ours by a decision somebody records rather than a guess
  in a migration. The sync never creates an account. See
  `docs/USERS_AND_TEAMS.md`, which also holds the three honest options for
  the Microsoft 365 sync and why that one starts with a decision

### What this stage still needs, and most of it is content

| | State |
|---|---|
| Plans | 7 plans, 42 inclusions, 150 cells, live. **Links, detail and out of scope text still to write** |
| Standards | **31 of 109 written down.** The other 78 are still only in the assessment tool |
| Processes | Screens built. **Nothing written yet** |
| Onboarding | Screens built. **No template yet** |
| Accountability | Screens built, teams and systems seeded. **Nobody assigned yet** |
| People | Teams, roles and the Halo sync built, reading 36 live agents. **Both lists are empty, nobody is on either, and the 14 Halo team names are unmapped.** This is what the plans are waiting on |
| Client documentation | **Not built.** Moved to stage 3, where it belongs |
| Network information | **Not built.** Moved to stage 3 |

**Done when:** Glyn stops opening the old tool to answer a question any of
these screens could have answered.

---

## Stage 3: The client page

**Built 22/11/2026. Not deployed yet.** See `docs/CLIENT_PAGE.md` for the
design and the decisions worth arguing with.

Asked for by Glyn on 21/11/2026 and deliberately deferred until plans were
finished. Everything built so far is organised by feature: a Plans screen, a
Standards screen, a Processes screen. **That is the wrong way round for the
person who actually uses it**, who starts from a client and wants everything
about them.

- **The client opened**, with its sections down the left: plans, standards,
  processes, assets, sites, documents, the roadmap, and who looks after them
- **Client documentation.** Free-form records filed by technology domain,
  header columns for what you filter and sort on and a JSONB body for the
  rich content. This is the ITGlue replacement proper
- **Network information.** VLANs, subnets, wifi. Either pulled live from
  Unifi or typed by hand, and **the screen must always say which**. A VLAN
  somebody typed and a VLAN Unifi reported are different facts with different
  trust, and rendering them the same is lying by omission
- **Search across clients**, for a person entitled to see them
- **Version history**, because the question is always what it said last week
- **Hand-written content is never silently overwritten by an import.** A
  disagreement raises a conflict for a person

This absorbs what was phase 7 and the unbuilt half of phase 4. They were the
same feature described twice.

### What is built, 22/11/2026

Migration 022. 46 new pure domain tests, 508 in the suite, all passing.
Verified end to end against a real client through the HTTP API, then looked
at in a browser, then every test row deleted.

- **The client page**, with ten sections down the left: overview, plan,
  standards, documents, networks, processes, assets, sites, onboarding and
  roadmap. The plan and the standards are drawn by the Plans and Standards
  screens' own renderers, handed this pane, rather than by copies
- **Documents**, filed by domain, with sections of plain text, a review date,
  and a status of draft, current or superseded
- **Version history**, written on every edit, saying what changed rather than
  that something did, and with any version able to be put back
- **Network information**: VLANs, subnets, wifi, WAN and VPN, structured
  rather than prose so stage 5 can compare it against what Unifi reports.
  **There is nowhere to put a wifi key, on purpose**, and a passphrase typed
  into the notes is refused with the reason
- **Conflicts**, which are documentation errors rather than network errors:
  the same VLAN id twice at one site, a subnet written down twice, two
  subnets that overlap
- **Search** across clients, sites, assets, documents and networks, recorded
  in the audit log like any other read, and saying when a list is capped
  rather than letting a partial answer look complete

**Still to build in this stage:** linking a document to the standard or
process it supports, attachments, and the conflict path for when an import
disagrees with something hand-written. The `source` column is the groundwork
for the last of those, but nothing imports a document yet, so there is
nothing for it to disagree with.

**Done when:** a technician at 2am opens a client in VersionFour and does not
need a second tab.

---

## Stage 4: Judgement, recommendations and the client roadmap

**Part built.** The assessment engine is done and deployed. The
recommendations and roadmap half is new, asked for by Glyn on 22/11/2026, and
is not built.

This is the stage that replaces a vCIO platform, and the point of it is that
**it is not a separate platform**. The technician who noticed the problem and
the TAM who takes it to the client are looking at the same record.

### Assessments: built, never run

- One assessment per client per point in time, **snapshotting the standard as
  it was on the day**, so editing a standard in January does not rewrite what
  November said
- **Two numbers, never one.** The alignment score, and how much of the
  standard was actually assessed. Bourkes reads 56.3% aligned on 26%
  assessed, and a product that shows only the first is lying by omission
- Not assessed lowers coverage and leaves the score alone. Not applicable
  leaves the standard out of the sum entirely. An assessment nobody has
  started has no score rather than zero
- **The weighting is the fix for a real flaw in the current report**,
  verified rather than assumed: today's overall figure is the mean of the
  scored domain percentages, not of the items, so a domain assessed on two
  items carries the same quarter of the headline as one assessed on nine

### Recommendations: the new part

A technician closes a ticket and notices the backup has been failing for a
fortnight, or the switch is unmanaged, or the server is out of warranty.
Today that observation dies in the ticket.

- **Anyone can raise a recommendation against a client**, from an assessment
  finding, a standard, an asset, a ticket, or just from having been there
- **A recommendation carries its evidence.** One raised out of thin air is a
  sales idea. One that carries its finding is a recommendation, and the
  difference is whether the TAM can defend it in the room
- **A TAM or a manager reviews it.** Accept, decline, or send it back. The
  review is a decision with an author and a reason, the same shape as every
  other override in this product
- **A declined recommendation is kept, with the reason.** The question in six
  months is never what we did, it is why we did not
- **Accepted means it goes to the client**, not that it has been agreed. Those
  are different states and collapsing them is how a roadmap fills up with
  things nobody has actually said yes to

### The client roadmap

- Agreed recommendations get a horizon and sit on the client's roadmap
- **The roadmap is a view of the same records, not a second list.** Nothing is
  copied, so nothing can drift
- Techs and TAMs see the same roadmap. The tech who raised it finds out what
  happened to it, which is the thing that decides whether anybody raises a
  second one
- **Client visibility is a flag, not a guess.** A recommendation under review
  is internal. A roadmap item has been discussed. The screen never has to
  infer which
- Then it is quotable in Quotory without anybody retyping it, which is the
  hook that already exists on the record and not an integration yet

**The design call, and it is worth stating because it could easily go the
other way:** a recommendation and an initiative are **one table, not two**.
They are the same object at different points in its life. Two tables means
copying on approval, which means losing the author, the evidence and the
thread, and it means two screens that drift apart. See `docs/STANDARDS.md`.

**Done when:** a technician raises a recommendation from a client page, a TAM
reviews it that week, and it appears on the client's roadmap without anybody
retyping it or opening another product.

---

## Stage 5: Live truth from the systems

**Not started.** The part that makes this better than ITGlue rather than a
copy of it.

- **Identity across systems first, and it deserves its own place rather than
  being smuggled into a connector.** A client is a client in Halo, an
  organisation in Ninja, a site under a console in Unifi and an organisation
  in Meraki. The names do not match and never fully will. Suggested links,
  scored, with the reasoning shown, and **a person confirms every one**.
  **Unmatched is visible, not hidden**: a Ninja organisation nobody has
  linked is either a client missing from VersionFour or a system nobody is
  watching
- Devices from NinjaRMM. Networks, wifi and security from Unifi.
  Organisations and appliances from Meraki
- **Every record stamped with when it was fetched, shown on screen**
- **Read-only.** VersionFour documents infrastructure, it does not change it

Assets already carry `ninjarmm_id`, `auvik_device_id` and `datto_id`, so this
stage inherits a populated join rather than starting from names.

**The people half of this is already here.** The Halo agent sync built in
stage 2 is the first thing that reads a person from a vendor, and it set the
pattern the rest will follow: match on a stable key, never on a name, write
the source beside the value, and report a disagreement rather than resolving
it. **The Microsoft 365 user sync belongs in this stage**, and
`docs/USERS_AND_TEAMS.md` holds the decision it waits on.

**Done when:** a client page shows real devices, and a stale page says it is
stale rather than looking fresh.

---

## Stage 6: Switching ITGlue off

**Not started.** Last, and the one stage that cannot be hurried.

- **The ITGlue migration.** `itglue_id` is already populated on Halo clients,
  so the join is an id rather than a name match. That is worth a great deal
  and is the reason this is tractable at all
- **Credentials and secrets.** Be honest about the consequence: **ITGlue
  cannot be switched off until this exists**, because its password manager is
  the part people use every day. So this is not optional, it is deferred, and
  the two are different

The credentials work starts with a decision rather than a build: whether
client credentials belong in VersionFour at all, or in a dedicated vault that
VersionFour links to. Building a password field because it is easy and
hardening it afterwards is how this product becomes the worst security
incident Lindentech has had. Whatever is decided needs its own encryption
key, an audit entry on every reveal, a break-glass path, and a threat model
written down before any code.

---

## Deliberately deferred: the Overview page

**Not started, and not to be started yet.** Raised 23/11/2026.

The first screen anybody sees still says "Phase 1 is in place: sign in and
the audit log. Clients, documents and the connectors come next", which has
been wrong for weeks. It carries no useful information at all.

**What it needs:** the things somebody should know before they are asked.
Numbers, gauges, visuals. Expiring domains, a client snapshot, what is out
of alignment, what has not been synced, what nobody is accountable for.

**Why it waits.** Deciding what goes on it now would be guessing. A
dashboard is a claim about what matters, and this product does not yet know:
no assessment has been run, no documentation has been written, nothing is
read from Ninja or Unifi, and nobody is on a team. Every one of those
produces a number that belongs here, and picking the numbers before the data
exists means building panels for figures nobody will look at and leaving out
the one somebody actually opens the app for.

The honest test is the same one the rest of this document uses: **Glyn stops
opening something else to find out what is going on.** That cannot be
designed from here, it has to be noticed.

**One rule it inherits.** Every figure on it says where it came from and
when it was last read. A dashboard is exactly where "not synced" quietly
becomes "zero", and a gauge reading zero because nobody fetched anything is
the worst version of the thing this product exists to avoid.

Until then the page says what it is rather than pretending. The lede being
three weeks out of date is its own small example of the problem.

---

## Deploy history

**19/11/2026.** Foundation, sign in, the audit log, clients, sites and the
scheduled sync. Glyn signed in with his Lindentech account, a Lindentech
account that was not pre-created was refused, and both attempts were in the
audit log.

**21/11/2026, morning.** Phases 3, 4 and 5 from `841a821`. Migrations 007 to
013 applied on boot:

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

The sign in hit the gotcha this file already records: `AADSTS70043` at the
six hour conditional access cap, with `az account show` reading happily from
the cache while every real call failed. A real API call rather than
`az account show` is what proved it.

**21/11/2026, afternoon.** Migrations 014 to 020. Everything the Plans screen
grew through the day: inclusion detail, plan groups, the staircase, client
overrides, the CSV import, the Halo agreement mapping, the quoted project
value and the light and dark picker.

**The matrix went up separately, and that is the lesson.** 7 plans, 42
inclusions, 150 cells, 4 bands, 49 group links and 2 Halo agreement mappings
were entered against a local database in a day, and a deploy carries files
and not rows. Copied with `scripts/copy-plans-to-production.mjs` behind a
firewall rule opened and closed by hand. See `docs/AZURE.md` for the two
one-line traps that cost an hour: the flag is `--name` and not `--rule-name`,
and on Windows Node cannot spawn `az.cmd` directly.

**Plans became the first screen anybody could use for real work**, and the
first content that exists in production and not only on a laptop.

**22/11/2026, morning.** Migration 021: teams, systems, who is accountable
and who is responsible, and a team, account manager and TAM on every client.
The one that needed care was turning `onboarding_roles` into `teams`. It
keeps the same ids, so the onboarding steps pointing at them keep pointing at
the same rows. Safe because production had the same six seeded rows and no
onboarding steps at all, which was checked rather than assumed. Teams and
systems arrive populated because the migration seeds them.

**22/11/2026, midday.** `ba3aaa6`. Accountability reaches processes, process
steps and onboarding steps. It also fixed a 500 that migration 021 had left
in production: the migration dropped `onboarding_roles` and repointed the
foreign keys, and the code still queried the dropped table. It never surfaced
because there are no onboarding templates to open yet.

---

## Open questions for Glyn

- **The other 78 standards.** 31 are written down, every one that appears on
  the Bourkes report. The rest are still only in the assessment tool
- **Whether an At Risk item caps its domain.** Six satisfactory and one at
  risk currently reads as 85%, and a missing UPS on the only host running the
  domain controller is not an 85% kind of problem
- **Whether a client sees their own alignment score**, and their own roadmap.
  It changes the tone of every comment written against either
- **Whether a recommendation needs an estimate before review.** A TAM
  reviewing fifty of them wants to sort by value, and value without effort is
  half a number
- **Whether client entitlement is per-person from day one**, or everybody
  sees every client until there is a reason not to. The audit log works
  either way, the access check does not. Teams, account managers and TAMs now
  exist on a client, so the data to do it properly is there
- Whether Meraki is worth a connector, or the footprint is small enough to
  defer
- **Whether the asset type list is right.** `MAC` against `Macbook`,
  `ProjectService`, `Security Products` and `Sim Cards` need somebody who
  knows what Lindentech puts in them. See `docs/ASSETS.md`

### Closed

- ~~Which top levels get imported.~~ 19/11/2026: 482 and 722. See
  `docs/HALO_CLIENTS.md`
- ~~Whether VersionFour signs in against the same Lindentech Entra tenant as
  Runway.~~ 19/11/2026: yes. Every Lindentech subscription sits in tenant
  `b431d9eb-f158-4a6a-a09d-dab4f79db809`, so there was never a second one to
  choose
- ~~Whether phase 3 is assets.~~ 20/11/2026: agreed, and everything after it
  moved down a number
- ~~The three technology domain overlaps.~~ 21/11/2026. MFA and Conditional
  Access go to Security, which was Glyn's call. Lifecycle stays with the
  domain that manages the device. Business Collaboration Platform is the
  platform, and the identity question filed under it is renamed Identity
  source of truth and stays in Identity
