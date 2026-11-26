# Multi tenant, from here on

Written 26/11/2026, before anything is built.

Glyn: *"I want to make this multi tenanted. I want to make our company
not a client. When you first sign up your company becomes its own
area. If we go to market this needs to spin up instances. I will have
a global catalogue of knowledge articles and processes that when you
join you get. So if you add NinjaRMM there will be KBs for setting up
the integration in here already. I would also want to build global
standards so they get pushed out of the box. From this point forward
the lens needs to be multi tenanted."*

---

## The good news: most of it is already done

CLAUDE.md has said since the first migration that every table carries
`tenant_id`, *"because adding it later means editing every query in
the codebase on the same afternoon"*. That call has paid off. An
audit of where things stand:

| | |
|---|---|
| Every table has `tenant_id` | yes |
| Users belong to a tenant | `users.tenant_id` |
| Sessions carry a tenant | `req.user.tenantId` comes off the session row |
| Stores take `tenantId` first and scope every query | yes, with four deliberate exceptions |
| Nothing in `src/` hardcodes the Lindentech id | correct, one throwaway script aside |

The four exceptions are right: the audit writer takes it on the
entry, and session and auth-flow lookups are by an unguessable id
where the id *is* the credential.

So the data layer is already multi tenant. Three things are not.

### 1. The tenant is chosen at boot, not per request

```js
req.tenantId = tenant?.id ?? null;   // captured once, from TENANT_SLUG
```

One process serves exactly one tenant. That is not a bug today and it
is the fork in the road below.

### 2. Content is seeded by migrations, pinned to one tenant

Technology domains, standards, onboarding roles, plan groups, the
plan feature added yesterday: all seeded in migrations against the
literal Lindentech UUID. Systems and teams are seeded `FROM tenants`,
so a second tenant row would get those and none of the rest.

**A second tenant created today would come up half furnished.**

### 3. There is nowhere to document ourselves

Lindentech is not a client row, which is what Glyn wants. But
documents, processes, assets, networks and contacts all hang off
`client_id`, so there is no home for how Lindentech supports itself.
Systems is the only screen that is about us, and it is under Admin.

---

## The fork: how many deployments

This is the decision everything else hangs off, and it is Glyn's.

### One deployment per tenant

`TENANT_SLUG` per App Service, its own database, its own connector
credentials. Close to what is there now, and "spin up instances" is
what Glyn said.

- **Isolation is absolute.** A breach of one MSP is not a breach of
  all of them. For a product CLAUDE.md already calls *"the map of
  every client's infrastructure, and in time the keys to it"*, that
  is worth a great deal.
- The code barely changes.
- Signing up means provisioning infrastructure, which is automation
  to write but it is deployment automation, not product risk.
- A catalogue update means every instance taking a new build, which
  is what a migration already is.

### One deployment, many tenants

The tenant comes from the request: a subdomain, or the signed-in
user. Cheap, instant signup, one place to update.

- Every query becomes a potential cross tenant leak. The product's
  own doctrine is that the failure mode is not somebody breaking in,
  it is *"a technician who had a reason to see one client quietly
  having a reason to see all of them"*. The same sentence with "MSP"
  in place of "client" is a much worse sentence.
- Row level security or an equivalent becomes mandatory rather than a
  convention, and every store would need re-proving.

### The recommendation

**One deployment per tenant**, with the catalogue shipped as data in
the repository rather than served from a central system.

It keeps the isolation this product has been built for, it is what
Glyn described, and it makes the catalogue a build artefact, which is
what the seeds already are. The cost is deployment automation, and
that is a cost in a place where a mistake is visible rather than
silent.

If the answer is one deployment, say so now: it changes the next
migration rather than the one after.

---

## Where the global catalogue lives

The same answer on either road.

Today's seeds are already a catalogue. They are just written as
migrations, pinned to one tenant, and impossible to update without
writing another migration.

### The shape

```
catalogue_items (
  kind         'standard' | 'document' | 'process' | 'system' | ...
  key          stable, such as 'edr-coverage'
  version      integer, bumped when the master changes
  requires     null, or a connector provider such as 'ninja'
  body         jsonb, the item itself
)
```

Provisioning expands those into the tenant's **own ordinary rows**,
stamped with where they came from:

```
standards.catalogue_key, standards.catalogue_version
documents.catalogue_key, ...
```

That gives four things:

**A tenant owns its copy.** Edit it, delete it, ignore it. It is an
ordinary row in the ordinary table, and every screen already works.

**Where it came from is visible**, so a tenant can see what is
Lindentech's opinion and what is theirs.

**Updates are offerable, never silent.** The house rule is that
hand written beats imported and imported never silently overwrites
it. A catalogue item at version 3 against a tenant copy at version 2
is an offer to update, and a copy somebody has edited says so before
anything is replaced.

**Conditional items work.** `requires: 'ninja'` means the NinjaRMM
setup knowledge arrives when the Ninja connector is first configured,
not at signup. That is exactly what Glyn asked for, and it is one
column.

### What goes in it first

Everything migrations seed today: technology domains, the 31
standards, onboarding roles, plan groups, the twelve systems, the two
teams. Lifting those out of migrations is the single most useful
piece of groundwork, because until it is done every new tenant is
half furnished.

---

## What our own company is

Glyn: *"I want to make our company not a client."* It already is not
one, so the request is really for the opposite: somewhere to put it.

The cheapest honest answer is **a client row flagged as self**, kept
out of every client list, count and import:

- Every client-page feature works on it immediately: documents,
  processes, assets, networks, contacts, standards, the lot
- The Halo import must never create, match or touch it
- It never appears in a client count, a client picker, or an asset
  total
- Its own section in the top bar, not under Clients

The alternative is a parallel set of tables for the MSP's own
documentation, which is the same screens written twice and is how two
screens drift apart.

**The risk to be explicit about:** a self row that leaks into a client
list is a screen that tells an MSP they have 66 clients when they
have 65, and worse, it is us in a list we are meant to be outside. It
needs a test, not a convention.

Systems then stops being an Admin screen and becomes part of that
area, which is what Glyn means by *"might have systems as its own
section and how we support ourselves"*.

---

## The groundwork, in order

Safe on either road, and worth doing before anything else is built:

1. **Move the seeds out of migrations** into a provisioning function,
   so creating a tenant furnishes it. Nothing else can be tested
   until a second tenant can exist.
2. **The catalogue table and the provenance columns.** Retrofitting
   provenance onto rows that already exist is the painful part, so it
   goes in before the catalogue grows.
3. **A self client**, flagged, excluded everywhere, with the test
   that proves it.
4. **Then** the signup path, whichever road it runs on.

## What this changes about everything after it

From here on, three questions get asked of every piece of work:

- **Is this content, or is it configuration?** Content belongs in the
  catalogue and arrives with the tenant. Configuration is theirs.
- **Does this assume one tenant?** A count, a total, a "the client" in
  a sentence, a seeded row.
- **Would this leak across tenants if the deployment were shared?**
  Even on the per instance road, the answer should be no, because the
  road can change and the queries should not have to.

---

# Groundwork laid, 26/11/2026

Glyn chose one deployment per tenant. Step one of four is done: the
seeds are out of the migrations.

## What went in

**`catalogue/`**, four JSON files, generated from what Lindentech
actually has rather than retyped: 14 technology domains, 31
standards, 12 systems, 2 plan groups. The global catalogue *is*
Lindentech's content, so it starts life identical to what has been in
use.

Edited in git from here on. Changing it is a commit, not a migration,
and on a deployment per tenant it ships with the build exactly as the
seeds it replaces do.

**`domain/catalogue.js`**, pure: what to apply, what is already
there, what the catalogue has moved on from, and what is waiting on a
connector. Plus a validator, so a catalogue that is wrong fails where
somebody can see it rather than halfway through furnishing a tenant.

**`catalogue_applied`**, the ledger. One row per item per tenant,
with the version and the row it became. A ledger rather than
provenance columns on six tables: less churn, and provenance is a
join when a screen wants one.

**`scripts/new-tenant.mjs`**. It creates no user: administrators
pre-create users, and that rule does not bend because a tenant is new.

## Proven, not assumed

A second tenant was created locally and came up with **14 domains, 31
standards all published, 12 systems, 2 plan groups, 0 clients and 0
users**. Run again, it applied nothing and skipped 59. Lindentech was
untouched throughout.

## The bug that found

Lindentech's ledger was empty, because migrations 010 to 034
furnished it and knew nothing about a ledger. So provisioning
Lindentech would have given it **a second copy of all 59 items**.

Hence `adoptExisting`: before deciding what is missing, find what is
already there under a catalogue key and record it as applied.
Provisioning Lindentech now adopts 59 and applies nothing, and its
counts stay at 31, 14 and 12.

That is the kind of thing that only shows up by pointing the new path
at the real data, which is the lesson of the whole week.

## What is deliberately not done

**The catalogue does not provision on boot.** The code is deployed
and no production tenant has been furnished from the catalogue,
because that writes to the production database and that is Glyn's
call rather than a deploy's. (The self row is the one exception, and
only because he asked for it: see below.)

**`requires` is built and unused.** The column and the logic for
"this knowledge arrives when NinjaRMM is connected" are there and
tested, and no catalogue item uses it yet, because there are no
knowledge articles in the catalogue to attach. Documents and
processes are the next kinds to add, and that is the knowledge brief.


# Processes in the catalogue, 26/11/2026

Step two, half of it. A new tenant now arrives knowing how to connect
the things it can connect.

## Processes yes, documents not yet

`process_templates` are tenant level and keyed, so they are a
catalogue kind with nothing else needed.

**Documents are not, and the reason is a good one.**
`documents.client_id` is NOT NULL, with the comment *"Documentation
belongs to exactly one client, and that is what access is checked
against."* A catalogue document, how to set up NinjaRMM, is about us
rather than about a client, and it has nowhere to hang.

Three ways out and only one of them is honest:

- Make `client_id` nullable, which breaks the thing the comment says
  is the point of the column
- A separate knowledge table, which is the same screens written twice
- **The self client**, which is exactly what it is for

So documents wait for step three rather than bending the access
model. That reordering is the finding, not a delay.

## Four processes, and what `requires` is actually for

```
connect-halopsa     unconditional
connect-huntress    unconditional
connect-easydmarc   unconditional
huntress-coverage-review   requires: huntress
```

The first version of this had the setup guides waiting on their own
connectors, which is a guide to connecting Huntress that arrives once
Huntress is connected. Useless.

**So: a setup guide is unconditional, because you need it before you
have the thing. `requires` is for what only makes sense once you have
it**, such as a monthly review of coverage. A tenant who does not use
Huntress should never see a Huntress review process, and a tenant
about to connect it should already have the guide.

There is a test holding that line: no `connect-` process may carry a
`requires`.

## It happens when you connect

Saving a connector now brings in whatever waits on it. Deliberately
not fatal: a catalogue item that will not apply is not a reason to
refuse somebody their credentials, and the next run picks it up.

## Proven

A fresh tenant: 62 items applied, **1 waiting on a connector**, three
setup guides published with six steps each. Calling the source path
for Huntress then applied the review process, and applied nothing the
second time. Test tenant removed, Lindentech untouched at zero process
templates.


# The self client, 26/11/2026

Step three. There is now somewhere to document ourselves.

## What it is

A `clients` row with `is_self`, created when a tenant is provisioned
and named after the tenant. Every client-page feature works on it the
day it exists: documents, processes, assets, networks, contacts,
standards. That is the entire reason it is a clients row rather than a
parallel set of tables, which would be the same screens written twice.

## What stops it leaking

Three things, and none of them is a convention.

**The list excludes it in the WHERE**, not behind an option. An option
is something somebody has to remember, and this failure is silent: a
list of 66 where there are 65 clients is us in a list we are meant to
be outside. The same goes for the counts, the team counts, the search
and, most importantly, `listForImport`.

**A unique index allows one per tenant.** Two self rows would be two
answers to "who are we", and the screens would take whichever the
planner returned first.

**A check constraint refuses an imported one.** `is_self` requires a
null `halo_id` and a source that is not `halo`. Without it a Halo
client of the same name could be matched to it, and a sync would take
it over, rename it or archive it at 3am.

## The test, not the convention

`test/selfClient.test.js`, gated on `DATABASE_URL` like the other
database tests, because the thing under test is the SQL. It makes a
throwaway tenant, puts a self row and an ordinary client in it, and
checks the self row is in none of the list, the archived list, the
search, the counts or the import, that it can still be opened on
purpose, and that both the second-self and the imported-self
constraints actually refuse.

Eight tests. 872 pass without a database, 902 with.

## Lindentech has one, 26/11/2026

Glyn: "Create it."

Which turned out to need building first, because the row had nowhere
to come from and nowhere to be seen:

- **`GET` and `POST /api/clients/self`**, declared above `/:id` so the
  word is not taken for an id. There is a test for that ordering,
  because it fails quietly.
- **An "Our company" button in the header**, which is the only way in:
  the row is in no list by design, so nothing else would ever reach
  it. It opens the ordinary client page, which draws it with no
  special casing at all. That is what the row being a `clients` row
  buys.
- **An honest empty state** for a tenant that has not got one, since
  absent is not empty, with a Create button for administrators and a
  sentence for everybody else.
- **A chip saying "Our company"** on the page, and "Back to overview"
  rather than "Back to clients", because a page that looks like a
  client we somehow have is the confusion worth spending two lines on.

And then **`ensureSelf` on boot**, next to the asset types, which is
the same slot and the same reasoning. The alternative was a button
Glyn has to find once and never again, and the signup path is going
to call this anyway: a tenant that predates the idea should end up
with what a new one gets. So the deploy is what created it, and it is
named after the tenant and renameable.

Driven locally before it went: the empty state, the Create button, the
toast, the chip, and the client list still reading 65 with nothing
named Lindentech in a search.

# Documents in the catalogue, 26/11/2026

Step four. Knowledge now ships with the product.

## Where a catalogue document lands

On the tenant's own company, which is why this kind could not exist
until there was one. `documents.client_id` is `NOT NULL` on purpose,
because that column is what access is checked against, and knowledge
about how we run this place is not about a client.

So a catalogue document is an ordinary row on an ordinary client
page. The documents screen draws it, the version history records
edits to it, and the links machinery can point a standard at it, all
without a line of special casing.

## What makes it honest

`source` is `catalogue`, not `hand`. That matters more than it looks:
the provenance module had exactly two stories, written by a person
and fetched from a system, and a catalogue document is neither.
Without a third it rendered as "Never fetched from catalogue. This is
what we have not pulled, not what is not there", which is true and
useless and reads like a broken sync.

It now says: this came with VersionFour rather than being written
here, edit it and it is yours, nothing will overwrite it. Which is
the whole arrangement in a sentence. `countFreshness` counts them
apart for the same reason.

Nothing upgrades in place. A newer version in the catalogue is
reported as outdated and applied to nobody, because hand written
beats imported and a tenant may have edited their copy.

## Five documents to start

Two that arrive at signup: how a client is matched to an
organisation, and how a standard is assessed. Three that wait on the
integration they are about: Halo, Huntress and EasyDMARC.

They are deliberately about the things that have already caught
somebody out. The EasyDMARC one opens by saying the organisation is
us and the client is a domain group, because that is the mistake this
build actually made and spent an afternoon on.

## The Catalogue screen

Admin, Catalogue. It says what is already here, what is not here yet,
what is waiting on an integration nobody has connected, and where the
catalogue has moved on. One button brings in what is missing.

Reading is separate from applying on purpose. A screen that offers to
furnish a tenant has to say what it is about to do first, and the
survey is read only: it works out what this tenant already has under
a catalogue key without writing a ledger row to find out.

Nothing has been brought in for Lindentech. The screen is deployed
and the button is Glyn's to press, because that writes to the
production database.

## Still to do, in order

5. Systems moving out of Admin and into the self area, which is what
   Glyn meant by "systems as its own section and how we support
   ourselves".
6. The signup path, which is the first caller of `provision` that is
   not a person pressing a button.

---

# Our own company, linked to Halo, 26/11/2026

Glyn: "can I link our company to Halo mapping?"

Not then, and three things said no. One of them was right.

## Why 040 refused it

Migration 040 gave the self row a check constraint: `is_self` required
a null `halo_id`. The reason was real. The client import works on
`halo_id`, so a self row the matcher could reach would eventually be
renamed, restated or archived by a sync at 3am, and nobody would
notice until they opened our own page and found somebody else's name
on it.

But that is an argument about matching, not about linking. Lindentech
is in Halo, as client 12, with sites, people and assets, and the whole
argument for our own company being a `clients` row was that every
client feature works on it the day it exists. The import is a client
feature.

## Two lists, which is the whole design

`clientStore.listForImport` is what the client import may **create,
rename, archive or report as missing**. It still ends `AND NOT
is_self`, and it always will.

`clientStore.listForPull` is what records may be **pulled into**. That
is the ordinary clients plus our own company, once it is linked.
Contacts, assets and the site half of the client import sweep this
one.

Those are two different questions and they were being answered by one
function. Separating them is what makes the link safe: the record is
ours, the things hanging off it are Halo's.

## Typed, never matched

An administrator searches Halo on our own company's Connected systems
card and picks the row. Nothing infers it from a name. The id is
confirmed against Halo before it is written down, and an id we could
not confirm is never written: Halo answering "no such client" and Halo
not answering at all are different sentences and different statuses,
because one of them is the person's mistake and one of them is ours.

The search is its own call rather than the imported set, because the
record is in top level 156 Internal Use Only, which the filter
excludes on purpose: 11 clients, 8 of them junk.

## Three guards, not one

1. **The constraint narrowed, not dropped.** `halo_id` is allowed.
   `source = 'halo'` is still refused: the row did not come from Halo.
2. **`applyImportPlan` carries `AND NOT is_self`** on every write. The
   plan is built from `listForImport` so this should never matter, and
   "should never" is how our own company gets renamed the week somebody
   changes the filter.
3. **`planImport` is told our Halo id** and excludes that record saying
   "is our own company, not a client", rather than offering to create a
   second us. Checked before the filter, so the reason on the preview
   is the true one and not whichever rule happened to catch it first.

## What the link does not bring

The name, the status and the top level. They are ours. The client
record is never confirmed against Halo, so the Connected systems card
does not show a last-synced date for us: that would be a sync that did
not happen. What is pulled says when on its own screen.

Unlinking stops the pulling and leaves what was pulled. Deleting it is
a separate decision, made on the records themselves, which still say
where they came from and when.

## Proven

Driven against the local copy on 26/11/2026: the picker, linking to
Halo 12, the card, Open in Halo, and unlinking again. The local row
was left unlinked, as it was found.

The two reads that matter, both writing nothing:

- The contacts preview swept **66** clients rather than 65, found 50
  new people and failed on none. That is our own staff arriving.
- The client import preview reported **create 0, missing 0, unchanged
  65**, and in the excluded summary: "is our own company, not a
  client", count 1.

Driving it found the bug, as usual. The admin check read `state.user`
inside a loop that has a local `state` of its own for the chip, so the
button was never drawn for anybody. It is now read once, above the
loop, with a comment saying why.

Nothing is linked in production. The button writes to the production
database and is Glyn's to press.

## Any client, not just us, 26/11/2026

Glyn, on the first cut: "I dont see mappings. because someone might
add a client manually and link later when they move to HaloPSA."

Right, and the first cut had built a feature of our own company when
the thing needed was a feature of a client. A client gets documented
before the PSA record exists, and when the record appears the two have
to become one row, or VersionFour holds two of them and a technician
reads whichever they found first.

So the button is on every client's Connected systems card, and the
self row is the one that behaves differently rather than the one that
has the button at all.

### What it says before it does it

Linking a hand written client is the one place in this product where
somebody deliberately hands a record over to an import. Hand written
beats imported everywhere else, so this cannot happen quietly. The
confirmation is built from the two records in front of you:

- **The names differ.** "Halo calls it X and it is Y here, and from
  now on Halo's is the one that wins."
- **It was typed in rather than imported.** "Joining it puts it in the
  import, so its name, top level and status come from Halo from the
  next run."
- **It is outside the import filter.** Then nothing will be pulled and
  the next preview will list it as in VersionFour but not in the
  filtered Halo set. The link still points, and Open in Halo still
  works. The picker marks those rows before you click, because finding
  out a day later is the version of this that wastes a morning.

Whether a candidate is in the filter is decided on the server, from
the saved filter, because the browser must never be the thing that
decides what counts as connected.

### One Halo client is one client

Checked before the write, so the message can name the other client:
"Halo client 1792 is already ABC Hygiene Restoration here." The unique
index would refuse it anyway, in a sentence nobody outside the store
can read.

Both the link and the unlink take a `version`. Two people deciding who
a client is, at once, is exactly the case optimistic concurrency is
for.

### What does not change

`source`. A client somebody typed in is still a client somebody typed
in, and that is a fact about the past. What changes is the future, and
the future is what the confirmation describes.

Unlinking stops the import seeing it. What was already pulled stays,
and keeps saying where it came from and when.

### Proven

Driven locally on 26/11/2026 with a throwaway hand written client,
since the local copy had none: the button, the picker with "outside
the import filter" on 168, all four confirmation lines, the join, the
card afterwards, the duplicate refused by name, a stale version
refused, and the unlink. Then our own company linked to 12 and
unlinked again, and an imported client checked for the sync date it
still shows and we do not. The throwaway client was removed.

### Where it actually is, 26/11/2026

Glyn, sent to the Connected systems card: "i cannot see anything."

He was looking in the right place. The client rail has seven groups,
they are all shut by default, and Integrations is the last of them, so
the only way in was a control nobody can see. I had gone looking for
it myself while testing and drew no conclusion from that, which is the
part worth remembering.

The Overview already has a card called "Where this client came from"
whose first row reads "Halo: not linked". That is where somebody asks
who this client is in Halo, and it was a dead fact. It is now the way
in, and Connected systems keeps its copy, because that card is where
somebody goes to ask about every system at once.

Linking from either card leaves you where you were rather than jumping
to Integrations.

### The screen he was actually looking at, 26/11/2026

"I dont see mappings" was not about the client page at all. Admin,
Integrations, HaloPSA had **no Mapping tab**, while Huntress and
EasyDMARC both have one, so on the page where somebody goes to ask
which of our clients are joined to the PSA there was nothing to see.
The tab is in `src/sync/imports.js`, one `joins: true` away, and Halo
was the only integration that joins clients without it.

Three rounds of this were spent adding the control to pages he was not
on. The lesson is the cheap one: when somebody says they cannot see a
thing, find out which screen they are on before improving another.

**Clients and HaloPSA** now lists every client with its Halo id, where
the row came from, when it last synced, and a Join or Change beside
it. The not-joined ones are listed first with a count, the joined ones
sit behind a toggle, and our own company is at the top of the list
because it is in no client list by design and is the row most likely
to need joining.

Halo's Mapping tab is not the security vendors' one. Theirs matches a
vendor organisation to a client by name for a person to confirm. Halo
writes its own join on the Halo id for everything the import brings
in, so this screen is only ever about what the import cannot do: a
client typed in here before the PSA record existed, and our own
company, which the import is never allowed to touch.
