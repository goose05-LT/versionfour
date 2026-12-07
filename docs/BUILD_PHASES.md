# VersionFour: build stages

What to build, in what order, and how you know a thing is finished.

## How to read this

**Nine modules, in the order Lindentech will fill them in.** One at a time,
finished, before the next starts. This replaced six stages on 23/11/2026,
which had replaced twelve phases on 22/11/2026. The old numbers are not
carried forward this time: they were a build order, and this is a working
order, so pretending they are the same list would be the confusing thing.
Commit messages before 23/11/2026 refer to the old numbering and the deploy
history below still uses it.

**Finished means finished.** A module is not done because its screens
exist. It is done when Lindentech is using it for real work and has
stopped using whatever it replaced.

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

## Where we are today, 23/11/2026

Reordered on 23/11/2026 around how Lindentech wants to work: **one module
at a time, finished, before the next one starts.** The exception is a thing
in another module that has to exist for the current one to be finishable,
and those are named in each stage rather than discovered halfway through.

| | Module | Code | Content |
|---|---|---|---|
| | **Underneath everything** | Done, deployed | Clients and sites real |
| 1 | **The client area** | Built, being worked on now | Nothing written yet |
| 2 | Processes | Screens built | **Nothing written** |
| 3 | Documentation | Screens built | **Nothing written** |
| 4 | Standards | Screens built | **31 of 109 written** |
| 5 | Onboarding | Screens built | **No template yet** |
| 6 | Assessments | Engine built, never run | Nothing assessed |
| 7 | Client offboarding | Not started | |
| 8 | The integrations | Halo only | |
| 9 | MCP, reporting and Claude | Not started | |

**The pattern in that table is the point.** Almost every module's screens
are built and almost every module is empty. That is not a backlog of code,
it is a backlog of decisions and writing, and the order below is the order
Lindentech will fill them in rather than the order they were built.

### What is in the database, locally, 23/11/2026

| | |
|---|---|
| Clients | 65 |
| Sites | 193, of which 39 are inactive in Halo |
| Assets | 7,939 |
| Plans | 7, with 42 inclusions and 150 decided cells |
| Standards | 31 of 109 |
| Systems | 12 |
| Processes, documents, networks, onboarding templates, assessments | **0 of each** |
| Teams, roles, people on either | **0** |

**Production holds less than this.** The assets are local only, and so is
anything entered since the last copy up. A deploy carries files and not
rows, and that has caught us twice.

---

## Underneath everything

**Done. In production.** The old phases 0, 1, 2, 3 and 8, plus the shell
work from 22 and 23 November. Everything below hangs off it.

- **Foundation.** Express, `pg`, `config.js`, `db.js`, `migrate.js`,
  `secretbox.js`. Migrations run on boot, before `app.listen()`, and the
  runner refuses to start if an applied file changed on disk
- **Sign in and the audit log.** Entra OIDC with a certificate client
  assertion, server side sessions, administrator pre-created users, no
  just-in-time provisioning, TOTP on the password break-glass path. **The
  audit log records reads as well as writes**
- **Clients and sites from Halo**, with the filter that makes the list
  usable, a preview before anything is written, and a schedule per import
- **Assets**, with Halo's types mapped onto Lindentech's own
- **Plans and the matrix.** The one screen that has done real work
- **Teams, roles, systems and accountability.** Anything can be accountable
  to a team, a role or a person
- **The shell.** One Admin section, a side nav per area, full width, and
  an IP allow list in front of the whole thing

---

## 1. The client area

**Where the work is now.** Built 22/11/2026, deployed, and being reworked.

Open a client and everything about them is down the left: overview, plan,
standards, documents, networks, processes, assets, sites, onboarding and
roadmap. The plan and the standards are not drawn twice; the existing
renderers take the pane as an argument.

### What it still needs

- ~~Layout.~~ Done 23/11/2026. The rail groups close and remember, the
  group headings read as headings in both themes, and the header carries
  Plan, Team and Account manager wherever you are on the client. See
  `docs/NAVIGATION.md`
- ~~Domains, Internet, VPN, Voice, Backups, Applications.~~ Done
  23/11/2026, and none of them is a new table: every one was already an
  asset type, so a section is the asset list asked a narrower question
- ~~Asset types and their fields, owned on screen.~~ Done 24/11/2026,
  migration 029. Add a type, set what it captures, fill it in on an
  asset detail page that did not exist before. Values live in their own
  column rather than in body, because the import writes body wholesale
  and would have destroyed them silently. See docs/ASSETS.md
- **Mapping a vendor field onto one of ours.** Steps 3 to 5 of the plan
  in docs/ASSETS.md. Not started, and worth having real hand typed
  fields in use first: what people actually fill in is the best guide to
  what is worth mapping
- **Linking an asset to a process.** `subject_links` already exists and
  already carries six kinds; `'asset'` is not one of the subjects. The
  detail page it needs now exists, so this is a one line migration and a
  block on that page
- **The Assets section is everything.** The typed sections are the same
  rows asked a narrower question, so an asset appears in both. That is
  deliberate: Assets is the index and nothing is hidden from it
- ~~Client contacts.~~ Built 23/11/2026. 2,507 brought in across all 65
  clients, 2,406 of them carrying an Entra object id. Filtered on the way
  in, typed by hand where Halo does not know, and never accounts. See
  `docs/CLIENT_USERS.md`
- **Rack diagrams.** What is in the rack, in which U, beside the assets it
  describes rather than in a Visio nobody opens
- **Issues**, which are not tickets. A ticket is work somebody is doing. An
  issue is a thing nobody has decided what to do about yet
- ~~Linking a document to the standard or process it supports.~~ Done
  23/11/2026. A document carries a What this supports block, pointing at a
  standard or a process
- **The conflict path** for an import disagreeing with hand-written
  content. Groundwork is in the `source` column; nothing imports a document
  yet, so there is nothing to disagree with

**Done when:** Glyn opens a client at 2am and does not need the old tool.

---

## 2. Processes

**Screens built, nothing written.** This is the first module whose content
is the whole job.

Inheritance already works: a client that follows the standard exactly
stores nothing, so an edit to a standard step reaches everybody who
inherits it and leaves alone anybody who already decided otherwise. Every
difference carries a reason and an author. A removed step still shows,
struck through, because deliberately not doing something is worth seeing.

### What it needs

- **The processes themselves.** Zero exist
- **Accountability on each**, which needs teams and roles to exist first.
  Both lists are empty as of 23/11/2026
- **A system against each step**, so somebody picking it up knows where the
  work happens

**Done when:** a technician follows a process out of VersionFour rather
than asking somebody.

---

## 3. Documentation

**Screens built 22/11/2026, nothing written.** The ITGlue replacement
proper.

Documents are filed by technology domain, hold plain text sections rather
than HTML, carry draft, current and superseded, and keep a version history
that says what changed and who changed it. Networks are structured columns
rather than prose, so stage 8 can compare them against what a controller
says. There is deliberately nowhere to put a wifi key.

### What it needs

- **Documents written**, which is the content job
- **A document linked to the standard or process it supports**
- ~~**Attachments.** No files, no images, and at some point somebody will
  want a network diagram~~ Images 27/11/2026, pasted into the prose and
  stored in Postgres, migration 043. Files 07/12/2026, migration 049:
  a named allow list, PDF, Word, Excel, PowerPoint, Visio, CSV, plain
  text and the four image types, 25 MB each, listed in the rail and
  always served as a download. The extension decides the format and
  the bytes have to agree with it, so a .exe renamed .pdf is refused.
  SVG and HTML are refused on purpose, because both run script and
  would run it on our origin. See `src/domain/attachments.js`

**Done when:** a client's documentation in here is better than the same
client's in ITGlue.

---

## 4. Standards

**31 of 109 written.** The library exists, the inheritance works, client
exceptions work.

A standard carries why we hold it in our words, how to assess it naming the
system the evidence lives in, a link to the guidance, and a weight.

### What it needs

- **The other 78 standards.** They exist in the assessment tool and not
  here
- **A system named on each**, which is what makes a standard checkable by
  somebody who has never seen the client
- **Accountability on each**

**Done when:** every standard Lindentech holds a client to is written down
here, in Lindentech's words.

---

## 5. Onboarding

**Screens built, no template.** A template, a run that snapshots its steps
so a template edit halfway through cannot change what somebody signed off,
and a completion report whose useful part is what was deliberately not done
and why.

Steps now carry a team or a role, after the two were separated on
23/11/2026.

### What it needs

- **A completion matrix.** What has to be implemented at onboarding, as a
  grid rather than a list, so what is outstanding is visible at a glance
  rather than counted. Glyn, 23/11/2026
- **The template.** One good one beats five arguments about five
- **A run against a real client**

**Done when:** a client is onboarded out of VersionFour and the completion
report is the thing that gets filed.

---

## 6. Assessments

**The engine is built, tested against the Bourkes numbers, deployed, and
has never been run.** It scores a client against the standards by domain
and by weight.

### Assessing against our standards is the first kind, not the only kind

The shape generalises: a security assessment, a cyber insurance
questionnaire, an Essential Eight review. Each is a set of questions with
evidence and a score. The thing to avoid is building the second one as a
copy of the first.

### What a plan should and should not tell an assessment

Glyn's idea, 23/11/2026: a client on Complete gets EDR, so the Endpoint
Protection standard is met automatically.

**The idea is right and the word "met" is wrong, and the difference is the
whole product.** A plan inclusion is a commercial promise. It says
Lindentech sells them EDR. It does not say EDR is installed on every
machine, and a green tick that means "we sold it to them" is exactly the
kind of thing somebody relies on at 2am and should not.

So three states, never rendered the same:

| | Where it comes from | What it means |
|---|---|---|
| **Expected** | The plan they are on | This should be true, because we sell it to them |
| **Assessed** | A person, with a date | Somebody looked and said it is true |
| **Verified** | A connector | A system reports it is true, and when it last checked |

An assessment then starts **pre-filled from the plan** rather than blank,
which is most of the value Glyn is after: a Complete client's assessment
opens with thirty standards already marked expected, and the assessor
confirms or contradicts rather than typing. **A gap between expected and
assessed is the single most interesting number this product can produce**,
because it is the list of things Lindentech is being paid for and not
doing.

The link from an inclusion to the standard it is meant to satisfy already
has somewhere to live: `subject_links` with kind `standard`.

**Restated 23/11/2026: "applying Complete auto adds Ninja backups and
Huntress EDR".** Same idea one step further on, and the same caution.
Putting a Ninja Backup and a Huntress EDR row into the client's assets
because of the plan would be inventing infrastructure: VersionFour would
be asserting those products are there, having never looked. What the
plan may do is create them as **expected**, drawn as expected, waiting
for a connector or a person to turn them into something observed. A row
that came from a contract and a row that came from the Ninja API must
never render the same, which is the `source` column's whole job.

### What it needs

- The other 78 standards, so an assessment is not 30% of the picture
- The inclusion to standard links
- One assessment run against a real client

**Done when:** an assessment is run, and the expected-versus-assessed gap
is a list somebody acts on.

---

## 7. Client offboarding

**Not started.** New on 23/11/2026, and it belongs here rather than at the
end: a client leaving is a thing that happens whether or not the software
is ready.

Two halves:

- **The export.** Everything documented about a client, in a form their
  next provider can read. This is the single largest deliberate data egress
  this product will ever perform, so it is audited, it says exactly what
  went out, and it is somebody's decision rather than a button anybody can
  press. **It is also the honest test of whether the documentation is any
  good**, because it will be read by somebody with no context
- **The offboarding checklist.** What has to happen: licences, tenancies,
  admin accounts handed over, agents removed, credentials rotated,
  monitoring stopped, the last invoice. Same machinery as onboarding, which
  is why it goes after it

**Done when:** a client leaves and nothing is forgotten, and the handover
pack is something Lindentech would be happy to be judged on.

---

## 8. The integrations

**Halo only today.** The part that makes this better than ITGlue rather
than a copy of it. NinjaRMM, Unifi, Huntress, ECPPro and whatever else
earns its place.

- **Identity across systems first, and it deserves its own place rather
  than being smuggled into a connector.** A client is a client in Halo, an
  organisation in Ninja, a site under a console in Unifi. The names do not
  match and never fully will. Suggested links, scored, with the reasoning
  shown, and **a person confirms every one**. **Unmatched is visible, not
  hidden**
- Devices and patch state from Ninja. Networks, wifi and security from
  Unifi. EDR coverage from Huntress
- **This is what turns "expected" into "verified"** on an assessment, which
  is why stage 6 comes first and this one makes it worth having
- **The Microsoft 365 user sync**, and the decision it waits on. See
  `docs/USERS_AND_TEAMS.md`
- **Every record stamped with when it was fetched, shown on screen**
- **Read-only.** VersionFour documents infrastructure, it does not change it

Assets already carry `ninjarmm_id`, `auvik_device_id` and `datto_id`, and
the import module already has a side nav with Ninja and Unifi listed saying
nothing reads from them yet, so this stage inherits a populated join and a
place to put the screens.

**Done when:** a client page shows real devices, and a stale page says it
is stale rather than looking fresh.

**Scoped 02/12/2026: see `docs/INTEGRATIONS_NEXT.md`.** Glyn handed over
the Cyber-First Onboarding Playbook v2.0 and his wish list for this
phase: documentation fields that fill themselves from the plan and the
integrations behind it, plus Access4, Quotory and Otter. That document
holds the seven states a derived field can be in, the four things it
would break if built carelessly, a gap analysis of the playbook's
nineteen-row stack against the six connectors in the catalogue, and the
five questions still open. **Nothing starts until documentation is
signed off.**

Three findings worth carrying here. One connector, Microsoft Graph,
answers seven of the playbook's rows and the whole MSP Core baseline,
and its authentication decision is the same decision
`docs/USERS_AND_TEAMS.md` is waiting on. Huntress, already built,
answers five more. And the systems list, the connector catalogue and
the playbook stack are three lists that already disagree, so
`docs/SYSTEMS_AND_INTEGRATIONS.md` comes before any new connector.

---

## 9. MCP, reporting, and Claude in the platform

**Not started, and last on purpose.** An AI that assesses clients is only
as good as what it can read, and until stages 1 to 8 are full it would be
reading an empty database and inventing the rest.

- **Reporting.** The client-facing output: alignment, roadmap, what changed
  this quarter
- **MCP.** A server over VersionFour's own data, so Claude can answer
  questions about a client in a conversation. Note the house rule this does
  not contradict: syncs call vendor REST APIs directly, because a job that
  runs at 3am with nobody watching needs the error handling, paging and
  rate limits to be ours. **MCP is for conversations, and this is one**
- **Assessment assistance.** Draft an assessment from what the connectors
  report, for a person to confirm. Never an assessment nobody signed

**Done when:** somebody asks Claude a question about a client and gets an
answer they would put in front of that client.

---

## Still to place: recommendations and the client roadmap

Designed in `docs/STANDARDS.md` on 22/11/2026 and not built. A technician
raises a recommendation, a TAM or a manager reviews it, and it becomes an
initiative on the client's roadmap. Both techs and TAMs see the same
roadmap, instead of a separate vCIO platform.

It is not in the numbered list above because Glyn did not place it, and it
fits in two places: it is the natural output of **stage 6**, since an
assessment that finds a gap should be able to raise one, and it is the
natural input to the **reporting** in stage 9.

**One table, not two.** A recommendation and an initiative are the same
object at different points in its life, and copying on approval loses the
author, the evidence and the thread. Now is the cheap time: there are no
initiative rows anywhere.

---

## Still to place: credentials, and switching ITGlue off

The last thing, and the one that cannot be hurried.

- **The ITGlue migration.** `itglue_id` is populated on Halo clients, so
  the join is an id rather than a name match
- **Credentials and secrets.** Be honest about the consequence: **ITGlue
  cannot be switched off until this exists**, because its password manager
  is the part people use every day. So this is not optional, it is
  deferred, and the two are different

The credentials work starts with a decision rather than a build: whether
client credentials belong in VersionFour at all, or in a dedicated vault
that VersionFour links to. Building a password field because it is easy and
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
- ~~**Whether client entitlement is per-person from day one**~~ Settled,
  03/12/2026, and built. Three modes on a person: every client, every
  client except the ones named, or only the ones named. The difference
  that matters is what happens to a client that does not exist yet:
  "except" picks it up, "only" does not. Migration 048,
  `src/domain/entitlement.js`, and a sweep in
  `test/clientEntitlement.test.js` that walks every client-scoped route
  and expects a 404
- Whether Meraki is worth a connector, or the footprint is small enough to
  defer
- **Whether the asset type list is right.** `MAC` against `Macbook`,
  `ProjectService`, `Security Products` and `Sim Cards` need somebody who
  knows what Lindentech puts in them. See `docs/ASSETS.md`
- **Where recommendations and the client roadmap sit** in the nine. They
  are the output of an assessment and the input to reporting, and Glyn did
  not place them when the order was set on 23/11/2026
- **What an offboarding export contains**, and who can press it. The
  format, whether it includes credentials, and whether a departing client
  gets everything or everything-except-our-opinions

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
