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
- **Per-person client entitlement.** Everybody who can sign in can open every
  client. The audit log records who opened which, so the question is
  answerable; the access check is still an open decision in
  `docs/BUILD_PHASES.md`
