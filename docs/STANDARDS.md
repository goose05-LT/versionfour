# Standards, technology domains and client alignment

Asked for by Glyn on 21/11/2026, from the Bourkes Real Estate assessment of
13/11/2026. **Proposed, not agreed.**

Lindentech holds a gold standard for how a client's IT should be built.
Business grade internet. Every switch managed. Every network device outside
the DHCP range, set statically. Security defaults off and Conditional Access
on. MFA for everybody. A client is assessed against that standard, the gaps
are weighted, and the result is one number a non-technical person can act on.

Today that assessment happens outside VersionFour and the output is a PDF.
This phase brings it inside, where it can hang off the client spine, cite the
documentation, and raise the work as initiatives.

---

## Technology domains come first, and they are not just for standards

The assessment groups everything under fourteen technology domains. The same
fourteen are how documentation should be filed, and how an initiative should
be categorised. A domain is therefore a **shared spine one level across from
the client spine**, not a field on the standards table.

This is why it gets built before client documentation rather than after.
Documents filed without a domain have to be refiled by hand later, and
"later" means every document anybody has written by then.

### The fourteen, from the assessment

| # | Domain |
|---|---|
| 1 | Identity and Access Management |
| 2 | Endpoints |
| 3 | Network and Internet |
| 4 | Servers and Core Infrastructure |
| 5 | Cloud Platforms |
| 6 | Business Collaboration Platform |
| 7 | Business Applications |
| 8 | Security |
| 9 | Backup and Disaster Recovery |
| 10 | Monitoring and Operations |
| 11 | Voice and Unified Communications |
| 12 | Devices and Hardware Lifecycle |
| 13 | Print Management |
| 14 | AI and Automation |

Editable, because the right list is a business decision and because this may
one day be another MSP's list. Seeded with these fourteen, owned per tenant,
not hardcoded.

### Three overlaps, settled 21/11/2026

Weighted scoring makes an overlap worse than untidy. It double counts. Each
boundary is now written into the domain's own description in the database,
because an overlap that only lives in somebody's head comes back.

- **Identity and Access Management vs Security.** Glyn's call: **MFA and
  Conditional Access are Security.** Identity keeps where identity comes
  from and who can use it, so source of truth, joiners movers and leavers,
  privileged access, SSO and access reviews. Security owns enforcement
- **Endpoints vs Devices and Hardware Lifecycle.** **The domain that manages
  a device owns its lifecycle standard.** The condition of a device in
  service is Endpoints, Servers or Network, which is what the assessment
  already does in practice: "Device health and lifecycle" under Endpoints,
  "Hardware warranty and lifecycle" under Servers, "Lifecycle: network gear
  supported" under Network. Devices and Hardware Lifecycle keeps what no
  device domain owns, which is **before it arrives and after it leaves**:
  procurement standards, warranty and lease arrangements, spares and stock,
  asset register accuracy, and secure disposal with data destruction
- **Business Collaboration Platform.** The domain is **the platform**: mail,
  files, Teams, sharing, retention, tenant configuration. The standard filed
  under it was really an identity question, so it is renamed **Identity
  source of truth** and stays in Identity and Access Management

---

## What a standard is

Not a checkbox. Five things, and the last three are the ones that make it
usable by somebody who did not write it.

| Field | What it holds | Example |
|---|---|---|
| **Title** | The standard | Network devices outside the DHCP range |
| **Why** | Our reason, in our words | Static addressing for switches, APs and printers makes support repeatable and stops a lease change breaking a port forward or a print queue |
| **How to assess** | The guide, and which system to look in | Unifi client list, or the Meraki DHCP table. Compare the reservation range against the device list |
| **Link** | A KB article or a process in VersionFour | Process: Network device addressing standard |
| **Weight** | How much being out of alignment costs | 3 |

Plus the wording for each rating, so two assessors reach the same answer. The
Bourkes report already carries these and they are good:

- **Satisfactory.** The control is in place and managed
- **Needs Attention.** Partially implemented, inconsistently applied, or
  missing key elements or coverage
- **At Risk.** Not in place, unmanaged, unsupported, or an unacceptable
  exposure
- **Not assessed.** Nobody has looked yet
- **Not applicable.** This client has no printers, so Print Management
  cannot be scored against them

**Not assessed and Not applicable are different facts and must never render
the same.** That is the house rule about absent not being empty, applied to a
score. One of them should make the coverage number go down. The other should
not.

---

## The scoring, and what the current one does

Worked out from the Bourkes report rather than assumed. The numbers check
out exactly.

**Per item:** Satisfactory 3, Needs Attention 1, At Risk 0, out of 3.
**Per domain:** points divided by three times the number of **scored** items.
Unscored items are already excluded, which is right.

Network and Internet: 4 satisfactory, 5 needs attention, 0 at risk, so
17 out of 27 is 62.96%. That is the figure on the report. The other three
domains verify the same way.

**The overall score does not work the same way.** 56.3% is the mean of the
four scored domain percentages, 33.33 plus 58.33 plus 62.96 plus 70.37,
divided by four. It is not the mean of the items. The consequence on Bourkes:

> Identity and Access Management was assessed on **2 items** and carries a
> **quarter** of the overall score. Network and Internet was assessed on
> **9 items** and carries the same quarter.

That is the flaw worth fixing, and weighting is how. Two changes:

1. **Weight the items**, so a missing UPS and a missing SSID naming
   convention do not cost the same
2. **Roll up by weight, not by averaging domains**, so a domain assessed on
   two items cannot swing the headline

### Two numbers, not one

Bourkes scored 56.3%. **81 of 109 items were never assessed**, so that
percentage describes a quarter of the standard. A single number here is a
stale page that looks fresh.

- **Alignment score.** Of what was assessed, how aligned is the client
- **Assessment coverage.** How much of the standard was actually looked at

Bourkes reads **56.3% aligned, 26% assessed**. Both belong on the screen and
both belong on the PDF, because the second one is the honest caveat on the
first and it is also the sales argument for finishing the assessment.

---

## Client level: edit the standard, and the assessment

Two different things, and the inheritance already built for processes is the
right shape for the first.

**The standards library is universal.** A client either follows it, excludes
a standard with a reason, or overrides its wording or weight with a reason.
Same three origins as a process step, same rule that a client following the
standard stores nothing, so an edit to a standard reaches everybody who
inherits it and leaves alone anybody who already decided otherwise.

**An assessment is a point in time.** It snapshots the standard's title, why
and weight as they were on the day, the way a checklist run snapshots its
steps. Editing a standard in January must not rewrite what November's
assessment said, or the trend line is fiction.

Each item carries the rating, the comment, who rated it and when. The Bourkes
report already does this and it is the most valuable part of it: the comments
are the actual work, and several are complete recommendations with hours
attached.

---

## Initiatives, and the path to Quotory

A finding that nobody acts on is a finding nobody needed.

An **initiative** is raised from an assessment item and carries it along:
the client, the domain, the standard, the comment, the recommended work.
Bourkes produced at least five without anybody having to invent them.

- Server refresh in 6 to 12 months, Dell R440 is 5 years 11 months old and
  the single host for the domain controller
- Networked UPS, currently none visible
- Autopilot deployment profile, 8 to 12 hours to set up, test and deploy
- Port forward cleanup, 19 in place, several undescribed and some legacy
- VLAN segmentation, with IOT, guest and management missing and the default
  VLAN still in use

Those are quotes. The Quotory connector is a later decision and a separate
phase, through the normal seam like any other vendor. What this phase owes
it is an initiative complete enough to quote from without reopening the PDF.

---

## Recommendations, review, and the client roadmap

Proposed 22/11/2026, not built. This is stage 4 in `docs/BUILD_PHASES.md`,
and it is the part that means Lindentech does not buy a vCIO platform.

An assessment is not the only place a recommendation comes from, and today it
is not even the most common one. A technician closes a ticket and notices the
backup has been failing for a fortnight, the switch is unmanaged, the server
is out of warranty. **That observation currently dies in the ticket.**

### The lifecycle

1. **Suggested.** Anybody raises it against a client, from an assessment
   finding, a standard, an asset, a ticket, or just from having been on site
2. **Reviewed** by a TAM or a manager. Accept, decline, or send it back
3. **Approved** means it is worth taking to the client. It does not mean the
   client has agreed
4. **On the roadmap** once the client has agreed it, with a horizon
5. **Quoted**, then **scheduled**, then **done**

Three and four are deliberately separate. Collapsing them is how a roadmap
fills up with work nobody has actually said yes to, and then nobody trusts
the roadmap.

### One table, not two

A recommendation and an initiative are **the same object at different points
in its life**, so they are one table.

The alternative is tempting: a `recommendations` table that gets copied into
`initiatives` on approval. It is worse, for three reasons. The copy loses the
author and the thread, so the technician who raised it cannot find out what
happened to it. It means two screens, which drift. And it makes the obvious
question, how many of Dan's recommendations get accepted, a join across a
copy rather than a count.

So `initiatives` grows the earlier half of the life rather than gaining a
sibling. **Now is the cheap time to do it**, because there are no initiative
rows anywhere yet, in production or locally.

### What gets added

- `status` extends to `suggested`, `on_roadmap` and `quoted`. The existing
  `proposed` default becomes `suggested`, which is a plainer word for the
  same state
- `reviewed_by`, `reviewed_at`, `review_note`. **A decline keeps its reason.**
  The question in six months is never what we did, it is why we did not
- `source` and `source_ref`, so a recommendation from a Halo ticket says so
  and names the ticket. An initiative already carries its assessment item or
  client standard where it came from one of those
- `horizon`, a quarter, and `target_date` for when it is firmer than that
- `client_visible`. **A flag, not a guess.** A recommendation under review is
  internal. A roadmap item has been discussed with the client. The screen
  should never have to infer which, and a half-formed internal note appearing
  in front of a client once is enough to stop people writing them
- Accountability comes for free. `responsibilities` is already polymorphic,
  so an initiative takes a `subject_type` of `initiative` and gets exactly
  one accountable person the same way a standard does

### The roadmap is a view, not a list

The client roadmap renders the same rows, filtered to those on it. **Nothing
is copied, so nothing can drift.** Techs and TAMs open the same screen. The
technician who raised something finds out what happened to it, which is the
thing that decides whether they ever raise a second one.

---

## Evidence: what gets assessed by hand, and what stops being manual

A standard names the system the evidence lives in. For now a person looks it
up and types the answer. Once the live connectors land, some of these answer
themselves, and the standard already says where to look.

| Standard | Answers itself from |
|---|---|
| All switches managed | Unifi or Meraki device list |
| Network devices outside the DHCP range | Unifi client list against the reservation range |
| Lifecycle: network gear supported | Assets, which already carry age |
| Device health and lifecycle | Ninja, which already carries OS and age |
| MFA enforced for all users | Entra, via Graph |

**It is still a person who confirms the rating.** The same rule as asset type
mapping and identity linking: the system suggests with its reasoning shown, a
person decides. An alignment score that moved overnight because a vendor API
hiccuped is worse than one that is a fortnight old and says so.

---

## Shape of the data

```
technology_domains      shared by standards, documents, assets, initiatives
standards               domain, title, why, how to assess, weight, rating wording
standard_links          to a KB article or a VersionFour process
client_standards        exclude or override, with a reason and an author
assessments             one per client per point in time, draft then published
assessment_items        rating, comment, author, and a snapshot of the standard
initiatives             raised from an item, carrying the finding with it

plans                   Lindentech's plans
plan_feature_groups     how the matrix is banded down the left
plan_features           one row per thing you can get, optionally naming a standard
plan_feature_values     the cell: yes, no, optional, add-on. No row means undecided
feature_links           to a process, a standard, a KB article or a document
client_plans            which plans a client holds, ended rather than deleted

onboarding_roles        account manager, engineer, security, billing
onboarding_templates    the standard onboarding
onboarding_template_steps  what has to happen, in order, and whose job
client_onboardings      one run, for one client
client_onboarding_steps the snapshot, and what actually happened
```

Migrations `010` to `013`. The seed comment in `011_standards_seed.sql` says
thirty; it is **31**. Migrations are append only and that one is applied, so
the correction lives here rather than in a file the runner would refuse.

Everything carries `tenant_id`. The standards library is a tenant's own, not
Lindentech's baked in, because the question of selling this has already been
asked and retrofitting that is a rewrite rather than a migration.

---

## Plans, and the matrix

Asked for by Glyn on 21/11/2026 and built the same day.

A technician on a ticket needs one question answered quickly: **does this
client get this.** Today that answer lives in a sales document, so it is
either out of date or nobody can find it.

- **The grid.** Inclusions down the side, plans across the top, banded into
  groups. The licensing grid shape everybody already reads
- **A blank cell is undecided, and undecided is never drawn as a cross.** "We
  have not decided whether this plan includes backups" and "this plan does
  not include backups" are opposite facts. The grid says how many cells are
  undecided, because an unfinished matrix that looks finished is worse than
  an obviously unfinished one
- **Four values, not two.** Yes, no, optional and add-on, each with a detail
  line for where a tick is not specific enough: "Business Premium", "up to
  10 devices", "quarterly"
- **Each inclusion links to a process, a standard, a KB article or a
  document**, so the grid answers "what do they get" and "how do we do it"
  in the same place
- **A client on two plans gets the better of the two**, and the screen says
  which plan gives it to them

### What an inclusion means, added 21/11/2026

A tick answers "do they get it". It does not answer the question that
follows, and that is the one that causes the argument. Glyn's own example:

> **Emergency site visits.** Included: a P1 or P2 we cannot resolve remotely
> and we come to site. Out of scope: recurring scheduled site visits, and
> coming to site to move desks.

So every inclusion carries sections of plain-text points, and the first two
are always there: **What's included** and **Out of scope**. Custom sections
can be added over time, "How we charge" being the obvious third.

- **An empty section reads as unwritten, not as empty.** An Out of scope
  list with nothing in it would otherwise say nothing is excluded, which is
  the opposite of the truth and is the exact thing this feature exists to
  stop. The grid counts the inclusions nobody has explained and, separately,
  the ones with nothing written as out of scope
- **What's included and Out of scope cannot be removed or renamed.** A
  section renamed is a section nobody finds
- **Points are plain text, never markup.** One point per line in the editor,
  and bullets somebody pasted in are stripped rather than doubled. Nothing
  here is rendered as HTML, so there is nothing to sanitise and no stored
  XSS in the product that holds the map of every client's infrastructure.
  That is the trade for not having a rich text editor, and it is the right
  way round for this product
- **Inclusion-level explanation, cell-level detail.** What Emergency site
  visits means is a property of the inclusion. What a particular plan gives
  you, "Billed at the call-out rate", stays on the cell
- **Links** go from an inclusion to a process, a standard, a KB article or
  any document. A process or standard link opens that screen rather than
  leaving the app
- Optimistic concurrency on the whole body, so two people editing different
  sections of the same inclusion gives the second a conflict rather than
  silently losing the first one's work

**Bands** can now be created, renamed, reordered and deleted from the Plans
screen. Before this they could only be made from inside the new-inclusion
dialog and never touched again. **Deleting a band does not delete what is in
it**: the inclusions come back as Ungrouped, where they are visible and can
be refiled, rather than disappearing with the band somebody tidied away.

A glossary was considered and not built. The inclusion's own sections are
the explanation, and a glossary beside them would be a second place for the
same words to go stale.

### Six values, and ticks, added 21/11/2026

Taken from Lindentech's own Cyber-First Plan Guide rather than invented. Its
legend is a tick, PAYG and No, and its grid also uses Quoted. Without both of
the last two, importing the guide would quietly lose information.

| Value | Reads as |
|---|---|
| `yes` | a tick |
| `no` | a cross |
| `optional` | Optional |
| `addon` | Add-on |
| `payg` | PAYG |
| `quoted` | Quoted |
| `project` | Quoted project |
| no row at all | undecided, and never a cross |

**Quoted and Quoted project are not the same thing**, and the matrix needs
both. **Quoted** is work inside the service priced per instance, which is how
the guide prices service requests on MSP Complete. **Quoted project** is
outside the plan: not business as usual, scoped and quoted, with a statement
of work for an infrastructure one.

The guide's own changes-and-projects table already separates them, charging a
BAU project and an infrastructure project by formal quote, and its
what-is-not-included section says projects, office moves and migrations are
quoted separately. A technician reading **Quoted project** in a cell knows
not to just go and do it, which is the whole reason for a second word.

It is drawn in a dashed outline rather than as a plain word, so it does not
read as one of the "you get this" answers sitting beside PAYG. The stored
value stays `project`; only the label is the longer phrase.

For a client on more than one plan the strongest answer wins: included beats
available beats chargeable, and a cross never beats anything, because "this
plan does not include it" says nothing about whether they have it some other
way. Incident response is PAYG on Core and included on Complete, so a client
on both gets Complete's answer.

### Plan groups, and the staircase, added 21/11/2026

**Archiving was the wrong tool for legacy plans.** Lindentech's legacy MSP
plans are still in use, with clients being moved off them one at a time, so
they are not retired and hiding them is exactly wrong. MSP Premium is the
example: it carries a lot and carries no security, and being able to stand it
next to MSP Complete and see what moving a client would add is the whole
point of having a matrix.

So a plan belongs to a **plan group**. Current plans and legacy plans are
separate matrices, and both can be shown together. Groups are editable and
there can be more than two. Archiving stays for a plan nobody is on any more,
which is a different fact from a plan Lindentech no longer sells.

**A plan can now be edited**: name, what it is, who it is for, its group, its
order, and whether it is archived. Before this there was no way to correct a
plan's name at all, which made the grid a row of words nobody could fix.

### Which plan groups an inclusion appears on

Added 21/11/2026, replacing a rule that was a guess dressed up as one.

A row used to appear on a matrix if any plan shown had decided about it.
That gets two things wrong:

- **Security awareness training was never on a legacy plan.** It should not
  be a line on the legacy matrix at all, not even a row of crosses, because
  **a cross says somebody considered it and said no**, and nobody did
- **Emergency site visits belongs on both.** Deriving that from the cells
  means it appears the moment somebody fills in one cell, which is backwards:
  where a row belongs is a decision, and it comes before the answers

So it is stored. An inclusion names the plan groups it appears on, and it can
name more than one. Ticking a group in the new-inclusion dialog adds that
group's plans to the list of plans to decide, which is the whole point of
ticking it.

**An inclusion that names no group shows everywhere.** Nobody has filed it,
which is not the same as it belonging nowhere, and the grid counts those so
they stay visible until somebody says. The migration backfilled from where
each inclusion already had answers, which is the best evidence there is.

**One group's matrix at a time, by default.** Current and legacy side by side
is a dozen columns, and it was the arrangement that made the missing rule
obvious. "Every group side by side" is still there for comparing a move.

### Adding an inclusion decides every plan at once

Pick the plan group first, then set every plan in it on the same screen,
with "included everywhere" and "not included anywhere" as one click. Adding
the row and then clicking eight cells is the same work spread over eight
screens, and the half-filled row in between reads as a row nobody has
decided.

The group defaults to whatever the grid is showing, since that is almost
always the one somebody is working in, and "Every plan" is there for an
inclusion that spans current and legacy.

Nothing is written until Save, and the cells are read before the first write,
so a failure halfway leaves a plain row rather than a row decided for some
plans and not others.

### The staircase

A matrix reads properly when the plan that includes least is on the left and
the ticks stack down from the top:

```
                          Core      Premium   Complete
MANAGED
  Monitoring and patching  tick      tick      tick
  vCIO reviews              x        tick      tick
HELPDESK
  Incident response        PAYG      tick      tick
SECURITY
  MFA on every account     tick       x        tick
  Managed EDR with SOC      x         x        tick
  Application whitelisting  x         x         x
```

Columns are ordered by how much each plan includes, ticks first and softer
answers as the tiebreak, **counted only over the rows every plan has an
answer for.** A row one plan has not been decided on says nothing about how
the plans compare, and counting it ranks a plan lower for a gap in the data
rather than for what it actually includes. That is absent-is-not-empty again:
an undecided cell is not a cross and must not weigh like one. It showed up
immediately in the real matrix, where one undecided cell put MSP Complete +
Governance, the most inclusive plan there is, on the far left. Rows are ordered by **which column first says yes**,
so every row included everywhere comes first, then the rows the second plan
adds, and the rows nobody includes fall to the bottom. Two rows on the same
step are ordered by strength, so a PAYG beats a flat no.

**Rows are sorted inside a band, never across one.** The bands are how
Lindentech files the thing, and reordering rows between them would be tidying
away the structure to make the ticks line up.

**Plan groups never interleave either.** Current plans stand together and
legacy plans stand together, in group order, whichever way the columns inside
a group are sorted. MSP Core, Legacy Premium, MSP Complete side by side would
be sorted correctly and read as nonsense.

**A plan nobody has filled in keeps its place.** It is not a plan that
includes nothing, it is a plan nobody has decided anything for, and ranking
it as the least inclusive would shove a brand new column to the far left and
look like a bug. The plans that do have answers staircase around it. This is
the same absent-is-not-empty rule the rest of the product runs on, applied to
a sort order.

### Setting the column order by hand

The column order is the `position` on each plan, and **Manage plans** moves
one left or right within its group, renumbering the group from ten behind the
scenes. Renumbering rather than swapping, because a group whose plans were
all created with the same position has nothing to swap.

"As entered" then follows that order exactly. "Least to most included" still
respects it as the tiebreak and for any plan nobody has filled in, so with an
empty matrix the two agree, and they diverge only once there are answers to
sort by.

**The staircase is not always clean, and that is the useful part.** Look at
the SECURITY band above: Core includes MFA and Premium does not. A legacy
plan is not a subset of a current one, and a broken step is precisely where
moving a client would cost them something. "As entered" is there for when
somebody wants their own order back.

### Archiving

A plan is **archived**, not deleted, which is the `retired_at` column
migration 012 already had. An archived plan keeps its own inclusions and its
own cells, so a legacy matrix stays readable forever; it just stops standing
beside the plans Lindentech sells today.

**The rows follow the columns.** An inclusion belongs on a grid if one of the
plans shown has decided about it, or if nobody has decided about it anywhere,
which is how a brand new inclusion stays visible long enough to be filled in.
An inclusion only a legacy plan ever used drops off the current grid on its
own, with no second archive flag to keep in step. The grid says how many rows
that hid, because a grid that quietly dropped rows is a grid nobody can trust.

### Importing a matrix from a CSV

A plan matrix is a spreadsheet everywhere else, so it imports as one.

```
Band,Inclusion,Description,MSP Core,MSP Complete
SECURITY: PROTECT,Multi-factor authentication on every account,,Yes,Yes
HELPDESK,Incident response and recovery,,PAYG,Yes
```

The band, inclusion and description columns are found by name. **Every other
heading is a plan.** Plans, bands and inclusions already here are matched by
name, ignoring case and spacing, and a plan the file names that VersionFour
does not have is created rather than dropped.

Preview then apply, the same as every other import in this product.

- **A blank cell is undecided, not a cross**
- **A value nobody recognises is listed, never guessed.** Those cells are
  left exactly as they are and the preview names each unreadable value and
  how many times it appears
- **`x` is ambiguous and is never guessed.** It means included in some
  matrices and excluded in others, and nothing in the file says which. The
  preview asks, and the apply is refused until somebody answers
- **An inclusion already here keeps its name, its description and everything
  written about it.** An import refiles it into the band the file gives it
  and writes its cells. It does not overwrite the explanation somebody wrote

### Bulk apply, and the Halo agreement join

A plan goes onto many clients at once. A client already on it is left alone
rather than counted as a change, because a bulk apply that reports work it
did not do is worse than one that does nothing.

**Halo's agreements can drive it.** `/ClientContract` is read-only through
the normal seam. The field names do not say what Halo's own contract screen
says, and the first version of this got it wrong by trusting them. Checked
against the screen for BOU0001 on 21/11/2026:

| Halo's screen | The API field | Reads as |
|---|---|---|
| **Contract Type** | `billingdescription` | Managed Services Agreement |
| **Agreement Subtype** | `subtype` | MSP - Legacy Premium |
| Labour Type | `contracttype_name` | Fixed |

`contracttype_name` is the **labour type**. Mapping on it gave two useless
buckets, Fixed and Pre-Pay.

Both real fields come back as bare integers, and no endpoint we can reach
names them: `/ClientContract/{id}` returns 401 for the API application we
hold. The names are in Halo's lookups, found by asking `/Lookup` for every
lookup at once, since `/Lookup?contract_id=<any>` returns all 2,450 entries
each carrying its `lookupid`:

- **lookup 28**, the contract type: Managed Services Agreement, IT Support
  Complete, IT Support Core, Microsoft 365 License Agreement, Data Service
  Agreement, Hosting Service Agreement and the rest
- **lookup 76**, the agreement subtype: MSP - Core, MSP - Complete,
  MSP - Legacy Premium, MSP - Legacy Standard, MSP - Legacy Essentials,
  MSP - Legacy Ultimate, ISP, M365 - CSP, Unmanaged

Those two lookup ids are per-instance Halo configuration, so the connector
reads them live rather than holding a copy. A pair Halo will not name shows
its bare id and says so, which is the honest failure.

**The pair is the key, and both halves matter.** On the live tenant the
single biggest pair is *Microsoft 365 License Agreement / MSP - Legacy
Premium*, 74 active across 43 managed clients. That is a licence agreement,
not a service plan. The same subtype under *Managed Services Agreement* is
50 active across 34 managed clients, and that one is the plan. Mapping on
subtype alone would have put every M365 licence agreement onto a managed
services plan.

The mapping is stored against the **ids**, not the names, so a subtype
renamed in Halo keeps its mapping. Auto-apply is off per mapping by default
and the apply previews first.

### What a client gets on top of their plan

Added 21/11/2026. Every current plan says no to workstation setups. One
client bought the add-on. The matrix is right and the client is different,
and both facts have to survive.

**Same shape as a standard's exception, one level across.** The plan matrix
is the standard; a client stores a row only where they differ. A client on
the plain plan stores nothing, so changing what a plan includes reaches
everybody who has not decided otherwise and nobody who has. Proved against
two real clients: the matrix moved from `no` to `addon`, one client followed
it and the one with an override did not.

- **The plan's answer never disappears.** An overridden row reads "yes, this
  client" with "their plan says no" beside it. Flattening those into one
  value loses the only interesting thing on the row
- **An override needs a reason.** An add-on nobody can explain later is a
  billing argument waiting to happen, and an inclusion somebody quietly
  removed is worse. There is a note field as well, for the start date, the
  quote reference, whatever else
- **It works both ways.** Adding the Out of Hours add-on, and taking
  monitoring away from a client who runs their own and asked us not to
- **An inclusion says who will not follow a change to it** before the change
  is made, the same as a standard does
- **Back to the plan** drops the override rather than setting the value back
  by hand, so the client resumes inheriting

A client's own screen leads with **Different for this client**, because that
is the part somebody opened it to find.

### The join that makes this worth building

An inclusion can name **the standard it is evidence for**. A client on a plan
that includes MFA gets a **suggestion** against that standard at the next
assessment, with the plan named as the reason.

**It is a suggestion. A person confirms it.** Same rule as asset type mapping
and identity linking. A plan says what we sold, not what is switched on, and
an alignment score that trusted the order form would be worthless.

---

## Onboarding a client

Asked for by Glyn on 21/11/2026 and built the same day.

The one process where forgetting a step is paid for months later, usually by
somebody who was not there. It is also the moment every other thing in
VersionFour gets created: the documentation, the exceptions, the plan.

- **Roles, not names.** Account Manager, Onboarding Lead, Engineer, Security,
  Service Desk, Billing. A step with no role is a step nobody does, and the
  screen counts those separately rather than letting them hide
- **Stages** so a sixty step onboarding is navigable
- **A step links to the process or standard that says how**, because a step
  reading "set up backups" with nothing behind it is a reminder, not an
  instruction
- **The run snapshots its steps when it starts.** Editing the template
  halfway through cannot change what somebody has already signed off or add
  a step they never saw and then report them as behind
- **Four states.** Pending, done, skipped and blocked. Skipping and blocking
  both need a reason, the same rule as an override
- **Complete means every required step is settled**, not every box ticked. A
  skipped step with a reason is settled. A blocked one is not
- **Finishing is a statement somebody makes**, not a side effect of the last
  tick. Finishing with required steps outstanding is possible and is recorded
  as exactly that

### The completion report

The useful part is not the percentage. It is **what was deliberately not done
and why**, because that is what somebody asks about in six months. The report
carries the skipped steps with their reasons, the blocked ones, what is still
outstanding, and the split by role.

---

## Who is accountable, who is responsible, and in which system

Added 22/11/2026, and it cuts across plans, standards, processes and
onboarding, because the answer is the same shape in all four.

| | |
|---|---|
| **Accountable** | Exactly one. A partial unique index, not a convention |
| **Responsible** | As many as it takes, because work gets shared |
| **The system** | Where the work actually happens |

Glyn's two examples are the test cases:

- **Monthly managed services report.** The Technical Account Manager is
  accountable **and** responsible. The same team on both counts is the normal
  case and the screen says so rather than treating it as a mistake
- **Quarterly security review.** The TAM is accountable for delivery and the
  Security team are responsible for doing it

**One accountable is the rule that makes the model worth having.** If two
people are accountable, nobody is. Setting a new one replaces the old one in
the same transaction and the screen says whose place it takes before the
change, not after.

A **team** is the usual answer rather than a person, because people change
and the work does not. A named person is allowed where one is genuinely
named.

### Where it is, as at 22/11/2026

| Subject | Accountable | Responsible | Systems |
|---|---|---|---|
| Plan inclusion | yes | yes | yes |
| Standard | yes | yes | yes |
| Process | yes | yes | yes |
| Process step | yes | yes | yes |
| Onboarding step | yes | **from the step** | yes |
| Client | the team, account manager and TAM below | | |

**An onboarding step is the exception, on purpose.** It already carries the
team whose job it is, and that team is snapshotted into every run that
starts, which is right: a run should freeze who was responsible at the time.
Asking again in the accountability block would be two places to keep in step,
so the block shows the step's team there and says where it comes from.

### Teams

Migration 013 created `onboarding_roles`, and it was already a list of teams
rather than anything to do with onboarding. Now that plans and standards need
the same list, an "onboarding" table answering "who owns the security review"
would be a name nobody could read, so it became `teams`, keeping its ids so
the onboarding steps still point at the same rows. **Technical Account
Manager** was added: a TAM is not an account manager, one owns the
relationship and the other owns the technical outcome.

### Systems

The tools the work happens in: Halo, NinjaRMM, Intune, Entra, Defender,
Huntress, ECPPro, Unifi, Meraki, SharePoint, Xero. Seeded only with the ones
named in Lindentech's own documents, and editable because the list changes
every year.

A link carries **what the system is used for here**, because the same system
means different things in different places: Huntress is where EDR is
implemented, and it is also the evidence for the managed EDR standard. With
no purpose of its own, the system's general one is shown and the screen says
it is the general one.

### Who looks after a client

A client has a **team**, an **account manager** and a **TAM**. An MSP's teams
look after different clients, and without this every screen is 65 rows and
everybody scrolls past the 60 that are not theirs.

- **"Only mine" is resolved from the session**, never from the query string,
  so one person cannot ask for another's list by editing a url
- **"Nobody" is a filter in its own right.** The clients nobody has claimed
  are the ones worth finding
- **A Halo sync never touches any of it.** Halo does not know about
  Lindentech's teams

---

## Open questions

- **The weight scale.** 1 to 5 is in. The seeded weights are a first pass and
  will be argued about, which is the point
- **Does a client see their own alignment score.** It changes the tone of
  every comment written against it
- **Does an At Risk item cap the domain.** Six satisfactory and one at risk
  reads as 85%, and "no UPS on the only host running the domain controller"
  is not an 85% kind of problem
- **The other 79 standards.** Thirty-one are in, every one that appears on
  the Bourkes report. The rest are still in the assessment tool

---

## What is built, 21/11/2026

Verified against three real clients rather than assumed, then every row of
demo data deleted.

- 14 technology domains, with the three boundaries written into their
  descriptions
- **31 standards seeded**, every one that appears on the Bourkes report, each
  with a why, a how to assess, an evidence system and a weight. Nine of the
  fourteen domains have no standards written down yet and the screen says so
  rather than looking complete
- A client with no exceptions stores **nothing**. Three real clients each
  resolved to 31 standard, 0 overridden, 0 excluded, with zero rows in
  `client_standards`
- An exception is visible with its reason and its remediation plan, and an
  excluded standard is **not asked again** at the next assessment: the second
  client's assessment had 30 items, not 31
- An override is snapshotted into the assessment as it read on the day, title
  and weight both
- Publishing freezes the number. Reweighting a standard afterwards left the
  published score where it was
- An initiative raised from a finding carried the finding's own words
- The plan grid, with an undecided cell staying undecided
- A plan inclusion produced a **suggestion** against the matching standard,
  and the rating column stayed null until a person set it
- An onboarding run snapshotted its steps, reported 80% settled with one
  required step outstanding while a step was blocked, and listed the skipped
  step with its reason
