# How VersionFour is navigated

Rewritten 23/11/2026, when the top bar reached eleven items and started
hiding things rather than offering them.

---

## The shape

**Three levels, and each one answers a different question.**

| | |
|---|---|
| The top bar | What kind of work is this |
| A side nav inside a section | Which part of it |
| The page | The thing itself |

```
Overview  Clients  Processes  Standards  Plans  Onboarding  Admin
```

Seven, and the seventh is only drawn for administrators. Search is in the
header beside them, because searching is not a kind of work, it is how you
get to one.

---

## Why Admin is one item and not seven

Import, Integrations, Audit log and Users were four entries in the top bar.
They have three things in common that none of the others do: they are set up
once and then relied on, they are administrator only, and nobody opens them
in the course of a normal day.

So they are one entry with a side nav:

```
Admin
  People        who can sign in, their team, and the Halo agent sync
  Teams         groups of people
  Roles         jobs people hold
  Systems       where the work happens
  Assets        our asset types, and the fields each one captures
  Integrations  every outside system, and everything about each one
  Audit log     who looked at what
```

## One place per integration, 25/11/2026

This took three goes in one afternoon, which is worth recording because
each wrong turn was a reasonable-looking one.

**First** there were two screens: Integrations for credentials, Import
for what gets read. Then Huntress needed somewhere to join its
organisations to our clients and to say which of its products answered
which plan feature, and that got **a third screen**, Admin, Security.
Glyn: *"Seems disjointed having that security section. Needs to flow.
So when we add new integrations the import and mapping is a consistent
experience."*

**Second** the third screen was folded into Import, as a page behind
the integration's name in the rail. Glyn found it by clicking
everything: *"If I expand Huntress or EasyDMARC and click what is
under, then there is not much. But if I click the heading that is where
the mappings are. Not obvious."* A heading that is also a button, whose
children are a different kind of thing, puts the page somebody needs
first behind the least clickable looking element on the screen.

**Third, and this is the one:** *"do we want to combine integrations
and imports... Then you select the integration that takes you to say
the HaloPSA page. This has lhs tabs for setup, import and maybe other
settings or things. Keeps it clean and navigation easy to follow."*

### What it is now

One Admin screen, two levels.

**Level one, the catalogue.** Every outside system, grouped by what
kind it is, each a card with a mark, what it is for, and its state.
Systems of record first.

```
PSA        HaloPSA     Connected 19/11/26, 1501 of 1501 clients
RMM        NinjaRMM    Not built yet
SECURITY   Huntress    Not connected
           EasyDMARC   Connected, importing domain authentication
NETWORK    Unifi       Not built yet
           Meraki      Not built yet
```

A card you can open is a button, so it looks like one and reaches the
keyboard. One that is not built yet is not, because a button that does
nothing is worse than no button.

**Level two, one integration.** Tabs down the left, in the order the
work happens in:

```
HaloPSA                      Huntress
  Setup                        Setup
  Clients and sites            Mapping
  Assets                       Security coverage
  Users
  Agents
```

**Setup** is the credentials, inline rather than in a modal, with what
it is allowed to read stated beside them and the choice of what to
import under it. Connecting is what somebody came to that tab to do.

**Mapping** is joining their records to our clients and pointing their
products at our plan features. It appears for an integration that has
records to join. Halo has none, and that is a decision rather than an
omission: its configuration belongs to the imports that use it, and the
asset type map is the asset import's.

**Then one tab per import**, each with its own schedule, its own run
history and its own configuration.

So adding a vendor is a catalogue row and, if it reads anything, a
block in `sync/imports.js`. It is never a new screen, and there is
never a question about where its settings went.

**A mark, not a logo.** Each integration gets a coloured initial, sized
the same, coloured by category. It separates them at a glance without
drawing an approximation of somebody else's trademark, and a real logo
file can replace it later without the layout moving.

**The sections were not rebuilt.** `app.js` moves the existing elements into
the pane at startup, so each keeps its markup and its wiring and only the way
in changes. A second nearly-identical screen is how two screens drift apart,
and the first thing to drift is always the wording of an empty state.

**Teams and Systems were modals** reached from two small buttons on the Users
screen. They are lists that other screens depend on, not dialogs, and a list
behind a button that looks like a tag is a list nobody finds.

### One tab per import, inside its integration

```
HaloPSA
  Setup               the credentials, and what to read with them
  Clients and sites   every client Halo has billed, filtered, plus their sites
  Assets              assets against a managed client, through the type map
  Users               the people who work at a managed client
  Agents              Lindentech's own staff, matched to existing accounts
```

**Each import has its own schedule.** There used to be one, called "the
sync", and it meant the client import: assets were a button somebody had to
remember to press and agents were a button that did not exist. Clients
change weekly, assets daily, and the staff list changes when somebody joins.
One schedule could not say that.

Each also has its own run history, keyed on its own `sync_runs.kind`, and
its own connector check. One import being switched off, or its connector not
being configured, has nothing to do with the others.

**An integration with nothing under it is still listed**, saying so. The
connector seam exists before the import does, and "we have not built that"
and "that does not exist" are different facts.

The client import keeps `client_import` and `client_import_schedule` as its
names. Renaming either would orphan every run already recorded and the
schedule somebody set in production.

**New schedules default to off.** The client one defaults to on in
production, because it has since before the others existed and a setting
that must be remembered in production is a setting that will be forgotten.
Turning on a nightly job that writes to every client's records is a decision
somebody takes, not one they inherit from a deploy.

### Where the mappings live

**With the import that is useless without them.** The asset type map is on
the Assets import, the Halo team map is on the Agents import. Both used to
be somewhere else: the type map was on the Assets screen and the team map
was on People.

**And the Assets screen followed the map into Admin**, 24/11/2026. Once the
map and the filter had moved, what was left in the top bar was the list of
our asset types and the fields each one captures. That is configuration:
set up once, administrator only, and not something anybody opens in the
course of a normal day, which is the same three tests Import and
Integrations pass. The top bar is for kinds of work, and "decide what
VersionFour records about a firewall" is not one. Glyn found it by looking
for it under Admin and not finding it, which is the shortest possible
argument that it belonged there.

Configuring the Halo credential and deciding that "Service Desk | Level 2"
means "Service Desk" here are different jobs, done by different people, on
different days. The credential is Integrations. The decision is Import.

### Each import's filter sits above its run history

The contact filter was built below it, at y=1023 on a 950px screen, so on
the screen it was built for it did not exist. Configuration decides what a
run does and history records what one did, so configuration goes first on
every import pane.

**Assets have a filter too**, added 23/11/2026. They had only the type map,
which decides what an asset is called rather than whether it arrives. Halo
holds 7,939 assets against managed clients and 2,996 of them are inactive,
so without the filter the first run brought in an archive and called it an
asset list.

Two switches, and both defaults are arguable rather than obvious:

| | |
|---|---|
| Inactive in Halo | **Out** by default. 38% of what Halo returns, and a decommissioned laptop is history rather than infrastructure |
| An excluded Halo type | **In** by default, flagged. Migration 008 decided that, because deleting documentation on the strength of a filing decision is how a documentation platform loses things |

An asset the filter leaves out is counted with its reason and does not swell
the type mapping worklist, so nobody is asked to decide what to call a type
that only decommissioned devices carry.

---

## Why People, not Users

**Because a client's staff are coming.** A client has contacts, and the
moment those arrive, "Users" means two things: people who can sign in to
VersionFour, and people who work at the client.

So the Lindentech side is **People**, under Admin, and it says on the screen
that these are Lindentech's own. The client side will live on the client page
as a section of its own, next to Sites and Assets, because that is where
somebody looks for them. They are not accounts and they never will be: a
client contact cannot sign in to VersionFour.

---

## Teams and roles are different lists

Added 23/11/2026, migration `024_roles.sql`.

| | | |
|---|---|---|
| A team | A group of people | Service Desk, Security |
| A role | A job somebody holds | Technical Account Manager, Patching Coordinator |

Migration 021 had one list holding both, which made Technical Account
Manager a team. It is not: nobody is "in" TAM, somebody **is** the TAM.

Anything accountable can now be a **team, a role or a person**, and the
screen says which with a chip beside the name. They are ordered by how long
the answer survives: a team outlasts a role, a role outlasts the person
holding it.

**Both lists started empty**, on purpose. The seven seeded rows were never
referenced by anything, so splitting them by guesswork would have put
invented decisions in the database where nobody could later tell them apart
from real ones.

A person is **in one team** (`users.team_id`, filled by hand or by the Halo
agent sync) and **holds as many roles as they hold** (`user_roles`). That
asymmetry is the real shape rather than an oversight.

---

## The client page is the other side nav

Built first, and it is the pattern Admin copies: sections down the left,
counts beside them, the thing itself on the right. Grouped on 23/11/2026,
because ten flat entries was a list rather than a structure and nobody
could see which ones belonged together.

```
THE CLIENT            Overview, Users, Sites
ACCOUNT MANAGEMENT    Plan, Roadmap, Initiatives, Recommendations, Issues
HOW WE WORK           Documentation, Standards, Processes
INFRASTRUCTURE        Assets, Networks, Domains, Internet, VPN, Voice,
                      Backups, Rack diagrams
APPLICATIONS          Client applications, SaaS applications
LIFECYCLE             Onboarding, Offboarding
```

**The groups answer different questions.** The client is who they are.
Account management is the commercial relationship and what happens next.
How we work is Lindentech's own way of doing things as it applies here.
Infrastructure is what they have. Applications is what they run on it.
Lifecycle is coming and going.

### The groups close, and that is the point

Added 23/11/2026, when the rail reached twenty entries and became a list
rather than a structure.

Each group is a button. Closed is the default, the choice is remembered
per browser in `localStorage`, and a group can be closed **even while you
are inside it**: forcing the current group open would make the one
control somebody is most likely to press do nothing, so it closes and
shows a small **here** instead. Nobody loses their place and nobody
wonders why the chevron lied.

**Everything is closed on arrival.** Seven groups and twenty one entries
is a wall, and the first job of a rail is to let you see its shape.

### What good UX actually says about this, because colour was the wrong lever

Two attempts. The first only darkened the heading, and Glyn still could
not see the sections in either theme. That is the useful clue, and the
reason is arithmetic rather than taste:

**The heading was 11px and its children were 14px.** The parent was
physically smaller than everything it contained. No amount of grey was
going to fix a hierarchy that is inverted on size.

The rule worth remembering: **hierarchy is carried by several channels at
once, and colour is the weakest one available.** The channels are size,
weight, case, colour, space, indentation and enclosure, and a heading
that loses on size has to win on at least two others. Colour alone also
fails WCAG 1.4.1, and it fails first for the people who most need the
structure.

So the group header now wins on three:

| Channel | Before | After |
|---|---|---|
| Enclosure | none | a filled band with a `--border-strong` edge |
| Colour | `--ink-faint` | `--ink`, 15:1 on the band in both themes |
| Indentation | children flush with the heading | children inset 10px under it |
| Size | 11px vs 14px | unchanged, and now it does not matter |

The band is only 1.07 against the card in either theme, which is why the
edge is the strong border rather than the soft one: **the border is what
makes it read as a block**, not the fill. Items stay `--ink-soft` until
one is current, so the heading is the loudest thing in its group until
you pick something inside it.

The same reasoning applies anywhere else this comes up. If a label and
the thing it labels are close in colour, the answer is almost never a
darker grey.

**Plan sits in Account management** rather than with the client, which is a
judgement call: it is what they buy, and the roadmap is what they buy next,
so the two belong beside each other.

### The header carries what is true wherever you are

Changed 23/11/2026. It read:

```
Managed Services - Corporate Clients · Managed Services - Premium · Halo 43
```

Four kinds of fact run together with no labels, so nobody could tell
which one was the plan, and two of them were about the record rather
than about the client. It now carries three labelled facts, and they
stay on screen in every section:

| | |
|---|---|
| Plan | What they bought. Every current one, because showing the first and hiding the rest is how somebody quotes the wrong entitlement |
| Team | Who looks after them |
| Account manager | Who owns the relationship |

**A button per joined system, top right.** It was a link in the chip
row; it is an action somebody takes, so it is drawn as a button beside
the other actions. One per system this client is **actually joined to**,
built from the connected tenant's own address. A tenant with no PSA
connected never sees one, and a way out that goes nowhere is worse than
no way out. Today that is Halo. It becomes a row of buttons the moment
anything else carries a client mapping.

**The sync chip left the header.** When a record last came in is a
question about the record, so it is on Overview under "Where this client
came from", with the top level, the customer type and the accounts id
that used to be in the subtitle. Nothing was dropped; it moved to where
somebody is already asking that question.

### Domains, Backups, Voice, Internet, VPN are not new tables

Added 23/11/2026. They are the **asset list asked a narrower question**.

Every one of them is already an asset type, seeded in
`src/domain/assetTypes.js` from a probe of the live Halo tenant: `domain`,
`website`, `internet_isp`, `vpn`, `voice_information`, `ip_phone`,
`sim_card`, `backup_information`, `client_application`, `saas_product`.
A section names the types it covers and filters on them, so a domain is
recorded once and read from two places rather than recorded twice and
disagreed about later.

That also answers the question of how this works for somebody who is not
Lindentech. **The sections follow the type list**, which is owned on
screen rather than in code, so a company with different infrastructure
gets different sections.

**A confirmed mapping is what counts.** An asset whose Halo type nobody
has mapped appears in Assets with the vendor's word for it, and
deliberately not in a typed section: calling it a domain on the strength
of a string nobody agreed to is the kind of quiet guess this product is
built to avoid. Where a client has any, the section says how many and
where to go and fix it.

Three empty states, because they are three different facts:

| | |
|---|---|
| No assets imported at all | A gap in what we have pulled. Says nothing about the client |
| Assets imported, none of this type | A statement about the client |
| Assets with an unmapped type | Neither, and named, with the count |

The browser has no bundler, so it cannot import the seed list. The two
are kept in step by `test/clientSections.test.js`, which reads `app.js`
as text and fails if a section filters on a key that is not a real type.
The failure it exists for is silent: rename a key and the section
quietly reads "no domains recorded", which looks exactly like an honest
answer.

### Integrations, last, because it is about the record

Added 24/11/2026. Which outside systems know about this client, and what
each one is joined to. It is where somebody goes when a field looks
wrong and they need to know which system to go and fix, which is the
whole reason "the system of record is named on screen" is a rule.

**Four states, and they are four different facts.** Built by
`src/domain/clientIntegrations.js`, server side, because the browser
must never decide what counts as connected.

| | |
|---|---|
| `mapped` | Connected, and this client has an id in it. Carries the id, when it last brought anything in, and the way out |
| `connectedNotMapped` | We hold credentials; this client is not joined to anything in it. A gap in the mapping, not a statement about the client |
| `notConnected` | The connector exists and nobody has set it up |
| `notBuilt` | Nothing reads from it yet. In the connector list, not in the product |

The two that get confused are the last two, and the difference is
whether it is anybody's job today. **Credentials that exist but are
switched off are not a connection**, so they read as `notConnected`.

**Only a joined integration reports a sync date.** A date on anything
else would read as "this came in then", and nothing came in.

With nothing joined the section says **No active integrations** and then
lists every system with the reason, because a bare list of names with no
explanation is exactly what makes somebody guess.

### Sections that are not built are still drawn

Users, Initiatives, Recommendations, Issues, Rack diagrams and Offboarding
are marked **soon** and open a pane saying what they will hold, how they
will work and which module builds them.

Hiding them would make the page look finished, and **a page that looks
finished is the one nobody tells you is missing something.** It also puts
the plan where the work is rather than only in a document.

### Issues are not tickets

New on 23/11/2026. A ticket is work somebody is doing. An issue is a thing
nobody has decided what to do about yet, and it stays open until it is
solved rather than until it is closed. Halo owns the first. This owns the
second, or there is no point having it.

**A count is absent until something has established it.** A nought drawn for
a section nobody has loaded is a claim rather than a count.

**Sites counts the active ones.** Halo marks a site inactive and keeps it,
which is 39 of 193 here, so the section hides them behind a toggle and says
how many are behind it. Hidden and gone are different, and a list quietly
showing one of six is the same lie as a stale page that looks fresh.

---

## Width, and why the shell is not a centred column

Changed 23/11/2026. `main` was `max-width: 1040px; margin: 0 auto`, which on
a 1900px screen left **430px of nothing down each side** and pushed the
section navigation into the middle of the page.

That is the right shape for a documentation site and the wrong one for an
application. The rules worth following:

- **An application shell uses the window.** Every SaaS product worth copying
  pins its navigation to an edge: Linear, Stripe, GitHub, Notion. A centred
  column is for something you read, and this is something you work in
- **Line length still matters, for prose only.** Paragraphs are capped at 64
  to 80 characters, which is where reading speed stops improving. A table is
  read across rather than down, so it is not capped
- **Navigation goes against an edge and stays there.** A nav that moves when
  the window resizes is a nav people hunt for
- **A ceiling, not a cap.** The content pane stops growing past 1440px on a
  very wide screen, so a three column table does not stretch across a metre
  of glass. The nav stays left either way, which was the thing that was wrong

So: full bleed shell, 28px gutters, a 220px nav rail hard left, prose capped,
tables free, pane ceiling at 1440.

---

## Where the how-to lives

One table, `subject_links`, for every subject that has a how-to. Added
23/11/2026, migration `025_links.sql`.

There were two: `standard_links` from migration 010 and `feature_links`
from 012, the same five columns twice. Systems wanted a third and processes
would have wanted a fourth. Both were empty, so this cost nothing today and
would have cost a migration across live content later. Every row was copied
across before either was dropped, so a link written between that being
decided and deployed survived.

Six kinds, in the order the picker offers them:

| | |
|---|---|
| A process here | points at a `process_templates` row |
| A standard here | points at a `standards` row |
| A document here | a document, or an address |
| A Halo KB article | an address |
| A system here | a `systems` row, or an address |
| Somewhere else | an address |

**The two that stay inside VersionFour come first**, because a link that
cannot rot beats one that can.

**A label in our words, not the target's.** "How we onboard a Ninja agent"
beats the title of whatever article it points at today, and the title is
the thing that changes. The picker never fills the label in from the
target, for the same reason.

### The pickers

Added 02/12/2026. Four of the six kinds point at a row in here, and until
this date only two of them could be chosen: a document and a system both
fell through to a bare address field, so "Related documents" on a
document could hold anything except a document.

- **A system was "by address"** because `subject_links` had no
  `system_id` to point with. It has one now, alongside the three that
  were already there. Glyn chose the record over a copy of the address:
  the link shows the system's address as the record holds it now, it
  follows when that changes, and a system with no address at all can
  still be linked, which eleven of Lindentech's twelve are.
- **A retired system is not offered** for a new link. The links already
  on it keep working and say `retired`, because a link to a system we
  have stopped using is a different fact from a link to one we are in
  every day.
- **Documents are offered by scope.** From a client's document: that
  client's own documentation and the universal guides, in two groups
  that are never run together. From a standard, a system or a process,
  which belong to nobody in particular: the universal ones only. Never
  another client's, in either direction.
- **The lists are read when the kind is chosen**, not when the form
  opens. Reading a client's documents is an audited event, and opening
  this form to paste a Halo article should not write one.

**Only http and https.** `javascript:` in a link label is the oldest trick
there is, and this one is clicked by a technician who assumes the
application checked. Refused by `src/domain/links.js`, which is where the
rules live and where they are tested.

A standard and a plan inclusion keep the screens they had. Their stores now
delegate, so the routes, the services and the browser did not change when
the table did.

### What is not built: documentation about a system, written here

`documents.client_id` is `NOT NULL`, because clients is the spine and every
document belongs to exactly one client. A system is Lindentech's, not a
client's, so there is nowhere for "how we use NinjaRMM" to live in here.

That is a decision rather than an oversight. Lindentech already writes this
in Halo KB in a house format, so the link out is the right answer today.
Giving VersionFour its own internal documentation means either a nullable
`client_id`, which weakens the rule everything leans on, or an explicit idea
of documentation Lindentech owns. Worth doing when something genuinely
cannot live in Halo, and not before.

---

## Systems: delete or retire

**Delete is offered only when nothing points at the system.** Where
something does, the count in the list is a button that names what: the
standards, plan inclusions, processes and onboarding steps holding it, each
with a way to open it and change it.

The reason is not referential integrity, which a soft delete would satisfy
anyway. It is that **a system that was the evidence for a standard is part
of why that standard says what it says.** Removing it leaves the standard
pointing at nothing with no trace of what it used to point at, which is the
failure this product exists to avoid.

Retiring keeps the record and stops it being offered again. That is the
right answer for a system Lindentech has stopped using. Delete is for
something that was never a system: a licence SKU typed into the wrong list.

The list is a table, with vendor as a column and the URL under the name. It
was a row of chips, which made the vendor, the count and the status all look
like the same kind of thing, and none of them look like a setting.

---

## A client's plan: sorted by what they get, filtered by the tiles

Changed 24/11/2026. The matrix came back in whatever order the query
produced, which meant reading all forty two rows to answer "what do they
get".

**Sorted by inclusion**, in the order somebody reads it: included, then
optional, add-on, PAYG, quoted, quoted project, not included, and
undecided last. Undecided is at the bottom rather than the top because
it is the smallest list and the least useful answer to the question the
screen exists for. Alphabetical within each band.

**The tiles are the filter.** The counts were already there and already
counted the right things, so they became the control rather than growing
a second row of buttons that could disagree with them. Click one to see
only those, click it again for everything, and a notice above the table
says what is hidden with a way back.

A tile whose count is nought is **drawn and does not take the click**.
The nought is a fact worth reading, and a filter that empties the table
is a thing somebody then has to undo.

---

## Dialog width

One modal, two widths. A question gets 520px. A dialog that is really a
screen gets 920px and two columns where there is room: a plan inclusion
carries a row per plan, what is covered, what is out of scope, who is
accountable and which systems it happens in, and at 520px that reads as a
column of fragments.

`openModal(title, body, { wide: true })`. Used by the plan inclusion and the
standard, and nothing else yet.

---

## What this does not settle

- ~~**Per-person entitlement.**~~ Built 03/12/2026, on People: every
  client, every client except the ones named, or only the ones named. It
  narrows the nav nothing, because hiding is not access control: it
  narrows what every route will answer, and the client list, the counts
  beside it and the header search with it
- **Where client contacts go**, beyond "a section on the client page". The
  shape of that is stage 5, when Microsoft 365 starts supplying them
- **What goes on Overview.** It earns its place, but it carries nothing
  useful: numbers, gauges, expiring domains, a client snapshot, what is out
  of alignment. Deliberately deferred rather than forgotten, because a
  dashboard is a claim about what matters and this product does not yet know
  what that is. See the Overview section in `docs/BUILD_PHASES.md`

### Integrations authenticate. Import decides what to read.

Split on 23/11/2026. They were one screen in effect: the credentials went
in and every import the registry knew about appeared, whether anybody
wanted it or not.

Now setting up an integration asks **what should we read from this**,
and only what is chosen appears under Import. An import nobody turned on
is drawn, quietly, saying it is off, because hiding it would make the
list look like all there is. Turning one off later does not remove what
it already brought in; it stops it running.

**The first run is gated on configuration.** A client import with no top
level chosen would bring in every client Halo has ever billed. A contact
import with no filter would bring in 29,878 people. So the first run
needs its filter saved, and the screen says which decision is missing and
why rather than just refusing.

**Only the first.** Having run once is evidence somebody looked at the
numbers, and asking again every time is a dialog nobody reads.

Three separate reasons nothing can run, each fixed somewhere different:
no credentials, not turned on, not configured. The screen says which.
The scheduler checks the same switch, because a schedule is not
permission: somebody can leave a schedule behind and then turn the import
off, and off has to win.
