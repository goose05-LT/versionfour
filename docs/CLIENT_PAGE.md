# The client page, documentation and network information

Stage 3 in `docs/BUILD_PHASES.md`. Built 22/11/2026.

Every screen built before this one is organised by feature: a Plans screen, a
Standards screen, a Processes screen. That is the right way round for
building and the wrong way round for using. The person this product is for
starts from a client at 2am and wants the lot.

---

## The page

Ten sections down the left: overview, plan, standards, documents, networks,
processes, assets, sites, onboarding and roadmap.

**The plan and the standards are not drawn again here.** `openClientPlan` and
`openClientAlignment` already knew how to render a client's plan and a
client's alignment, so they take the pane as an argument and draw into it.
They remember which pane they were last given, so a re-render after an edit
lands where the reader is looking rather than on the screen they came from.

A second nearly-identical renderer is how two screens drift apart, and the
first thing to drift is always the wording of an empty state.

### Counts in the nav

A section shows a count once something has established it, and nothing
before. **A nought drawn for a section nobody has loaded is a claim, not a
count**, and it is the same mistake as a stale page that looks fresh, one
size down.

---

## Documents

A title, where it is filed, and a body of sections.

- **Filed by technology domain**, the same fourteen the standards use, so a
  document and the standard it supports are found the same way. Unfiled is
  visible and last, because it is a job rather than an error
- **Sections hold plain text, not HTML.** Nothing stored needs sanitising,
  and a technician cannot put a script tag into the map of every client's
  infrastructure by pasting from a web page
- **An empty section survives being saved.** Somebody who adds a heading and
  comes back tomorrow has to find it still there, and an empty heading on the
  screen is a visible question rather than a silent absence
- **Draft, current and superseded.** Superseded is kept on purpose and hidden
  by default: it answers what we used to do, which is a different question
  from what we do
- **A review date, and no review date is its own state.** Not a pass and not
  a failure. Documentation nobody rereads goes wrong quietly, and the
  wrongness is found at 2am by somebody with no way to check

### Why `kind` is free text

A CHECK constraint on the kinds would mean a migration every time somebody
invents one on a Tuesday, and a lookup table would mean a screen to manage
it. The column is free text, and the editor offers what this tenant already
uses with a short starter list underneath. Typos stay visible because the
list shows what exists.

This is the one place in the schema where that is the right call. It is right
here because the list is a business decision that changes, and wrong for
things like a plan inclusion value, where the set is fixed and the database
is the only place a mistake cannot be argued with.

---

## Versions

`document_versions` holds the content **as it was before each edit**, so the
table is the history and `documents` is the present. Writing the new content
there instead would mean every read of the current version had to go and find
the latest row.

- **The history says what changed**, worked out by comparing the two states:
  "Edited Escalation", "Added Who to tell", "Title, Domain". A list of twelve
  identical "edited" rows answers nothing
- **It names who changed it.** A version history without an author answers
  half the question
- **Putting a version back is an ordinary edit**, so it writes a version row
  of its own. Going back is as visible as the change that caused it

---

## Networks

VLANs, subnets, wifi, WAN links and tunnels, as **columns rather than prose**.

The reason is stage 5. Unifi and Meraki report the same facts, and a
paragraph cannot be compared against what a controller says. Structure now is
what makes "hand-written beats imported, and imported never silently
overwrites it" something the code can enforce later rather than something
this document merely asserts.

### There is nowhere to put a wifi key

Deliberately. Stored client credentials are stage 6, they begin with a
decision rather than a build, and a passphrase column added because it would
be handy is how this product becomes the worst security incident Lindentech
has had.

`security` says WPA3 Enterprise. It does not say what the key is. A
passphrase typed into the notes field is refused, with that sentence as the
reason, because somebody will try it exactly once.

### Conflicts are documentation errors, not network errors

VersionFour reports what Lindentech has written down. It does not claim to
know what is on the wire. Three are detected:

- The same VLAN id twice at one site. The same id at two different sites is
  normal and is not flagged
- A subnet written down twice
- Two subnets at one site that overlap

A host address is recognised as its subnet, so `10.0.1.37/24` and
`10.0.1.0/24` are not reported as two different networks. Both forms are
kept: the one somebody wrote, so the screen is not silently correcting a
person, and the one it means, so the overlap check works.

---

## Where every record came from

`src/domain/provenance.js` answers one question for every imported record,
rather than each feature answering it again slightly differently.

**Three states, kept apart.** Hand written. Fetched recently. Fetched a long
time ago. And a fourth that matters most: **never fetched, which is not stale
but unknown**. A screen that renders those the same is lying by omission, and
the sentence it prints says so out loud: *never fetched from Unifi, this is
what we have not pulled, not what is not there.*

Hand written is a source like any other and says so on screen, rather than
being the silent default everything else is compared against.

---

## Search

Across clients, sites, assets, documents and networks.

- **ILIKE, not a trigram or full text index.** Postgres extensions have to be
  allow-listed through Azure's `azure.extensions` server parameter, and a
  search that works locally and fails on deploy is worse than a plain one
  that works in both. When the row counts make this too slow, the fix is an
  index decision taken with real numbers rather than a guess taken now
- **Each list is capped and says so when it is full.** A capped list that
  looks complete is the same lie as a stale page that looks fresh
- **Two letters minimum.** Asking for everything is not a search, and the
  first eight of each table would not be an answer
- **A search is in the audit log**, with the term. In a documentation
  platform the interesting event is somebody looking, and a search is the
  broadest looking there is

---

## What this stage has not built

- **Linking a document to the standard or process it supports.** Standards
  and plan inclusions already carry links outward; documents do not yet carry
  them back
- **Attachments.** No files, no images
- **The conflict path for an import disagreeing with hand-written content.**
  The `source` column is the groundwork, but nothing imports a document or a
  network yet, so there is nothing to disagree with. It belongs with the
  connector that first writes one, in stage 5
- ~~**Per-person client entitlement.**~~ Built 03/12/2026. Every person
  carries one of three modes: every client, every client except the ones
  named, or only the ones named. Everybody is on "every client" until an
  administrator says otherwise, which is what they all had before. A
  client somebody may not see answers the same 404 as one that does not
  exist, and the refusal goes in the audit log, because the 404 means
  nothing else in the system will ever mention it

---

## Filtering a client's assets, 25/11/2026

Glyn: *"I would want to be able to filter assets better. So showing
totals and being able to filter by server etc easily. Showing inactive as
we might have linked assets and documents etc, so dont want them to be
deleted when we offboard."*

Three counts rows and a search box, all over the same list.

**Archived assets now come down with the client.** They did not before:
the server filtered them out, so an asset archived when a client was
offboarded was invisible, which reads exactly like deleted. The page
decides what is on show; the server does not decide it is gone.

**The counts are over everything, not over what is showing.** A count
that changes when you filter is a number nobody can use. So the tiles
always say what this client has, and the line under them says how much of
it is on screen.

**One function behind the counts and the table.** `filterClientAssets` is
what the table iterates and what the chips are drawn from, so a chip
cannot promise a number the table does not show. That is a stronger
guarantee than a test on two implementations that agree today.

**A type nobody has mapped is named with Halo's word and marked.** On a
real client that is rows like `Remote Mgmt (IPMI) (Halo)`, which is both
a useful filter and a visible piece of work outstanding, rather than
blending in as though it were one of ours.

**Nothing matching a filter is not the same empty state as a client with
no assets,** and it says so: "This client has 150 assets. None of them
match what is picked above."

The filter resets when you open a different client, or the type picked on
one shows an empty table on the next and reads like missing data.

---

## Security, 25/11/2026

Glyn: *"Clients section probably needs security as well. So, when they
are only our plans some get EDR etc... EDR, SAT, ITDR which will sync
from Huntress. Manually set if out of our standard. Password manager,
Email Security, Easy Dmarc."*

### It is a view, not a new table

Every one of those is already a plan feature. The Security group holds
seventeen of them, imported from the Halo agreements: Endpoint
Protection, Security Awareness Training, Identity Threat Detection &
Response, Password Management, Email Security, 24/7 Threat Detection &
Response and more.

"Manually set if out of our standard" is already built too, and has been
since phase 5: `client_inclusions` is a per-client override with a
mandatory reason, and the screen shows the override **and** what the plan
says, because the interesting part of the row is that this client is
different and why.

So the Security section asks the same rows a narrower question. The same
reasoning as Domains and Internet being filtered views of the asset list:
a second place to record the same fact is a second place for it to be
wrong.

### Which group is the security one is stored, not guessed

Matching a group called "Security" would work for Lindentech and quietly
show the wrong rows for anybody who calls theirs something else.
`plan_feature_groups.domain_id` already pointed at `technology_domains`,
where `security` is defined as "enforcement and defence: MFA, Conditional
Access, threat protection, email security, awareness training and
incident response". It had simply never been filled in.

`032_security_group_domain.sql` backfills it by name **once**, where it is
unambiguous. From then on it is a stored decision somebody can change. A
tenant with no match gets an honest empty state rather than a guess.

### The column that says nothing, on purpose

The table has four columns: what, entitled to, where that comes from, and
**in place**. The last one reads "not checked" on every row, and a notice
under the table says why: nothing yet reads Huntress, the password
manager or EasyDMARC.

Entitled to EDR with nothing reporting is the row that matters at 2am and
in a QBR, and it is a different fact from being entitled to it. Drawing a
tick there from the plan would make the one column worth having the one
column nobody could check.

### What is not built

The Huntress sync, and the table behind it. That is deliberately not
designed yet. The asset field mapping was designed on 24/11 without
anybody having read what Halo returns, and three things in it were wrong;
the probe the next morning corrected them. The same applies here: the
shape of what Huntress reports, and whether coverage is per endpoint, per
organisation or both, is a question for the API rather than for a
whiteboard.

**Probed 25/11/2026. See `HUNTRESS.md`.** Coverage is reported both ways,
and per organisation it is nearly free: one list call carries agent, SAT
learner, identity and log source counts for every client, and one call
per client adds which products are actually active along with how many
agents have stopped calling home.

Three of the six rows can be answered from it: EDR, SAT and ITDR. Email
Security cannot, because Huntress sells the product but publishes no per
organisation count of it, only incidents, and a client with the product
and no incidents would render identically to a client without it. The
password manager and EasyDMARC are other vendors.

The real work is the join. Nothing in a Huntress organisation points at a
Halo client, and `clients` can carry a `halo_id` and nothing else, so
either a column per vendor goes on or a `client_links` table does.

**Glyn picked the table, and it was built the same afternoon.**
Migration 033, and `HUNTRESS.md` has the whole of it. On this page what
changed is the last column.

### The in place column now reads something

Six states, and they are six different facts:

| | Means |
|---|---|
| running | Huntress lists the product as active, with its count |
| not running | Huntress listed this client's active products and this is not one |
| counted, not confirmed | only the quick read has run: a count, but not whether the product is on |
| not read yet | joined to Huntress, nothing fetched |
| not joined to Huntress | our gap, not a statement about the client |
| nobody has checked | no source can answer this one |

Only the first three can be drawn as a chip. The other three are absent,
not a cross, because "Huntress says they are not running it" and "nobody
asked" are opposite facts.

Under an EDR row that is running, a second line says how many agents have
**stopped calling home** or are out of date. Deployed and working are
different, and that line is the only place the difference shows.

### Three new counts above the table

**running per Huntress**, **entitled and not running**, and **not calling
home**. The middle one is the number this whole section exists for: they
pay for it and the system that would run it says they are not running it.

### EasyDMARC, probed the same day

See `EASYDMARC.md`. Two things can answer it and they answer different
questions: one call per client against the organisation it is joined to,
which knows whether mail is actually passing, and a batched DNS lookup
that needs no organisation and covers every client at once but only
knows what is published.

The blocker is not the API. **No plan feature in the Security group is
what EasyDMARC reports.** Email Security in the Halo agreements means
inbound protection, which is Defender for Office 365 or Huntress, not
outbound domain authentication. Mapping EasyDMARC there would be the
name matching mistake one level up. Either a feature gets added for it,
or it belongs on the Domains section as a fact about a domain rather
than an entitlement, or both.

**Built 25/11/2026.** Migration 034 added the feature, 035 added the
reading, and the connector is in. The in place column gained a seventh
state, **partly**, because domain authentication is per domain and
three of four sending domains at reject is neither protected nor
unprotected. A partly row on a client who pays for it counts towards
entitled and not running.

The provenance block under the table now writes one line per system,
since Huntress and EasyDMARC are joined and read independently and one
sentence covering both would be wrong about one of them.

Nothing has called EasyDMARC yet: they have to enable API access for
the account first.

### Domains stopped being a list of names

The per domain detail was already being stored and nothing drew it. The
Domains section now shows the join: a DMARC column and a Mail passing
column on each asset EasyDMARC knows about, and underneath, the domains
EasyDMARC watches that nobody here has written down, each with an Add
as a domain button.

That last list is what the join is for. Three domains documented, five
being watched, and two of them undocumented is a gap found for free out
of two things already in the database.

Adding one creates an asset with `source = 'easydmarc'` and no
`halo_id`, so it reads "not from Halo" and the Halo import will never
think it owns it. It is the first write into `assets` that is not the
import, and it is audited as one.

The Security row links through with **See the domains**, because
"partly, 3 of 4" is a dead end without a way to find out which one is
not.

### The provenance block replaced the apology

It used to say nothing reads Huntress. It now says which organisation the
answers came from and when it was read, that the organisation was matched
by name if nobody has confirmed it, why the last read failed if it did,
and how many rows still have no source at all.

---

# The site page, 26/11/2026

Glyn: "I see sites is there. So having site overviews, with information
on site, key contacts (syncing from PSA), access information like site
access information etc. The network information etc should be filtered
to that site if it is site only internet. Or if you are at the top
level you will see both site internet connections etc."

Sites were a table with no way in: thirteen rows that could be read and
not opened. A site is where the work physically happens, so it gets a
page.

## Three piles, not two

The rule the page turns on. Everything with an optional `site_id` is
split into:

- **this site's**, which carries this site's id
- **the client's, with no site named**, which carries none
- **somewhere else's**, which is counted and never listed

The third one matters most. Listing another site's subnet on this page
is the kind of helpful that has somebody reading the wrong network at
2am, so it is counted and left.

The second one is the honest half. A network filed to no site is not
this site's, and it is not nothing. It is shown, below, saying "3
networks are recorded for the client without a site. They may or may
not be here", with a way through to the client-wide screen. Nobody has
said those are here, so the page does not say it either.

That split is a pure function with tests, including one that exists
only to assert another site's record never reaches this page.

## What is on it

**Where it is.** Address, phone, timezone, last synced, and a link into
Halo. The address has three states rather than two: an address, no
address, and never fetched. A site Halo listed but whose detail was
never pulled says so in those words.

**Key contacts.** Halo's own `is_key_contact` flag, not a judgement
made here, so a wrong one is fixed in Halo. Perth has 66 people at it
and two of them flagged: the two are drawn and the other 64 are behind
"Show everybody", with the count always on the screen.

**Network and internet**, filtered as above.

**Assets here.** By type first, because 395 rows is a wall and "239
workstations, 51 IP phones, 17 access points" is an answer. The list is
one click away.

**Documents filed to this site.**

**Getting in, and what to know.** The hand-written half, in the same
sections documents use, through the same normaliser. Only the body is
editable: the name, address and phone are Halo's, so an import never
has to resolve a conflict that could have been avoided.

## The line about codes

A box called access information is exactly where somebody types an
alarm code, so the card says, on screen: no codes, PINs or keys, those
are credentials, they are a later stage with encryption at rest behind
them, and a note is not the place. Same stance as the networks table,
which has a column saying WPA3 Enterprise and no column for the
passphrase.

## Driven, not assumed

The local database has no networks and every site had its detail
fetched, so two of the states could not be seen with the data as it
stood. Obviously fake rows went into the local copy, the states were
driven in a browser, and the rows were taken out again. Production was
not touched. It found a real bug: "1 networks is recorded", now a test.
