# Are we actually doing it

A design, for Glyn to pull apart. Nothing here is built.

Glyn, 07/12/2026: "I would want to add a section where we have plans, but
also a datasheet on what we do and is it being done type thing. Example would
be are we doing quarterly security meetings? Are we doing patching and is it
confirmed. Are we doing DR testing etc."

---

## The gap, in one line

VersionFour can already answer **what we sold them**. It cannot answer
**whether we are doing it**. Those are two different facts and today only one
of them has a screen.

The plan matrix says MSP Complete includes a Quarterly Security Review. It
says nothing about whether ABC Hygiene has had one this quarter, or ever. A
client could be eighteen months into a plan with four reviews unheld and
every screen in the product would still show a tick.

That is the same failure the honest data rules were written for, one level
up. Absent is not empty, applied to a promise instead of a field.

---

## The three facts that have to stay apart

Everything below follows from this. Get it wrong and the feature becomes a
compliance dashboard, which is the thing the guide's own language rules
forbid us from producing.

**1. "We said we would" and "we did" are different facts, and a screen
showing one must never look like the other.** The matrix is the promise. The
datasheet is the record. They are drawn differently and they are never
merged into one tick.

**2. A commitment with nothing recorded is not a commitment we failed.** It
is one we cannot prove. Three states, not two: done, overdue, and nothing
recorded. The third is the honest default and it is where every row starts on
day one.

**3. How we know is as important as whether.** Three grades, counted
separately and never added together:

| Grade | What it means | What the evidence is |
|---|---|---|
| **Measured** | A connector read it from the system that knows | A value and a fetched-at |
| **Evidenced** | A person did it and left an artefact | A link to a ticket, document or report that exists |
| **Asserted** | Somebody ticked a box | A name and a date, and nothing else |

A datasheet reading "92% of commitments met" where sixty of them are ticks is
exactly the lie this product exists to prevent. So there is no single
percentage. There are four counts across the top: measured, evidenced,
asserted, nothing recorded.

---

## The shape

A **commitment** is: for this client, because of this plan, we do this thing,
this often, and here is how we know.

```
commitments                 the catalogue: what a commitment is
  plan_feature_id           which inclusion it comes from, where it does
  standard_id               or which standard
  cadence                   monthly | quarterly | six_monthly | annual
                            | continuous | on_event
  grace_days                how late before it reads overdue
  evidence_rule             how it is meant to be proven
  system_id                 where that evidence comes from, when measured

client_commitments          who it applies to
  derived from the plan matrix, never typed
  waived_at, waived_by, waived_why

commitment_events           it happened, and this is how we know
  period_start, period_end
  grade                     measured | evidenced | asserted
  value, unit               for the measured ones
  ticket_ref, document_id, link_url
  confirmed_by, confirmed_at, note
  source                    connector | hand
  fetched_at
```

**The cadence is already stored, on the matrix cell.** Migration 053 put it
on `plan_feature_values`, which is the plan and the inclusion together, so
one inclusion sold at three intensities is three cells with one row name.
A commitment reads the cadence from the cell rather than keeping a second
copy, which means the datasheet and the matrix cannot disagree about how
often something is owed.

Deliberately not a flag on `plan_features` saying "this one recurs". An
inclusion recurs because somebody set a period on it, which is derived
rather than typed.

**Who it applies to is derived, not typed.** If Quarterly Security Review is
Included on MSP Complete, every client on MSP Complete has that commitment,
because the matrix said so. Nobody maintains a second list. Move a client
between plans and their datasheet changes with them, which is the only way it
stays true.

**The grade stored is what it actually was, not what it was meant to be.** A
commitment whose evidence rule says "measured" but which somebody ticked by
hand is recorded as asserted. Storing the intention would hide the gap.

### The cadence field is not optional, and here is why

**Built on 07/12/2026**, as migration 053, ahead of the rest of this design.
It looked like a detail when this file was first written. Two of the twelve
questions in `OPERATIONS_GUIDE.md` turned out to be the same problem, and
this field is the answer to both.

**Restore testing** is sold annually on the entry plan and quarterly above
it. **Security review** is sold annually, six monthly and quarterly across
the three plans. In both cases it is one service at three intensities, and
the plan matrix cannot say so: a cell holds `Y`, `N`, `addon`, `payg` or
`project`, and none of those is "four times a year".

The alternatives are both bad. Put the frequency in the inclusion name and
you get Annual Restore Testing and Quarterly Restore Testing as separate
rows, which is how a twelve row matrix becomes a forty row one. Leave it out
and the matrix is true and useless.

So the division of labour is:

- **The matrix says whether.** One row, ticked per plan.
- **The commitment says how often.** Per plan, because the same inclusion is
  sold at different intensities.
- **The datasheet says whether it happened**, and how we know.

That is three facts that today are one tick.

---

## Auto capture, by source

This is the part worth getting right, because a commitment that needs a human
to record it is a commitment that stops being recorded in about six weeks.

### Halo: the cheapest and biggest win

A saved ticket query becomes an evidence rule. "A closed ticket for this
client, in this category, of this type, in this period" is evidence the thing
happened. That alone covers:

- Quarterly Security Review: a review ticket closed inside the quarter
- Restore testing: the guide already says restore evidence is recorded in
  Halo, so the ticket exists, nobody is counting it
- Monthly Managed Services Report and Monthly Security Report
- Post-incident reviews, against the guide's 5 business day rule
- Onboarding: the guide says an onboarding is not complete until every
  platform component is evidenced in Halo

Halo is already connected. This is reading, not building.

### Ninja: the measured ones

- Patch compliance per device, rolled up per client. Covers Patch Management
  and the guide's separate workstation and server targets.
- Last reboot per server, against the guide's rule that every server reboots
  within 90 days of a patch. That rule is already written as an alert and is
  measured by nobody.
- Backup job status and last success. Covers Backup Monitoring, and makes
  visible that monitoring a backup is not testing a restore.
- Agent check-in. Covers 24/7 Infrastructure Monitoring.

### ECPPro: the first one that is genuinely measured

What each tenant is licensed for. This is the cheapest measured fact in the
whole design, because it is a read of a number rather than a judgement about
whether work happened, and because `LICENCES.md` makes it checkable against
what the plan requires.

It covers a question nothing in the product can answer today: is this client
licensed for what we sold them. A client on a cyber plan without Business
Premium, or an Email Security inclusion with no Defender for Office 365 P1
behind it, is a real finding and nobody would currently see it.

Worth building early for a second reason. A datasheet whose rows are all
asserted teaches people that the grades are decoration. One genuinely
measured row, visibly different from the ticks beside it, teaches the
opposite.

### ConnectSecure

Vulnerability counts and remediation age per client. Covers the Vulnerability
Management inclusion and the guide's "100% within 14 days for High, 7 days
for Critical" target, which currently has no measurement behind it anywhere.

Confirmed on 07/12/2026 as what replaced Compliance Manager, so it is
probably also behind Security Compliance Management and the ISO 27001, SOC 2
and Essential 8 reporting the guide promises on the top plan. Worth checking
before the datasheet points two inclusions at it.

### Huntress

Agent coverage per client, SAT campaign completion, phishing simulation runs.
Covers Security Awareness Training, 24/7 Threat Detection & Response and
ITDR.

### Inforcer

Baseline drift per tenant. Covers Microsoft 365 Security Management and
Advanced Access Controls. Drift is negative evidence, and negative evidence
is still evidence: "we checked and it has moved" beats silence.

### EasyDMARC

Policy state per domain. Covers Domain Authentication (DMARC) the moment
somebody decides whether it is in the plans at all.

### VersionFour itself

Document review dates, standard assessment dates, the Security tab's
`checkedOn` and `reviewDue`. All already stored, all already dated. The
datasheet reads them rather than asking anybody to record the same thing
twice.

---

## Self-confirming actions

Three rules, and the feature lives or dies on them.

**Derive first, confirm second.** Never ask a person for something a system
already knows. Where a connector can measure it, measure it. Where Halo
probably holds it, go and look, then ask one question:

> Ticket 14233, closed 2 December, looks like this quarter's security review
> for ABC Hygiene. Is it?

Yes is one click, and it records **evidenced**, not asserted, because the
ticket is the artefact. This is the same pattern as the Security tab built on
07/12/2026: the mapping proposes, a person confirms, and the record says
which of the two it was.

**Confirming costs one click.** The only thing a confirmation must capture is
the link. If there is genuinely nothing to attach, the person can still say
"I did this, nothing to attach", and it is recorded as asserted and drawn
differently. Making somebody justify a tick is how the tick stops happening.

**Due work comes and finds you.** A "what is due" list on the Overview,
across every client, not a page somebody remembers to open. The guide's
cadences are the schedule and they are already written: monthly report,
quarterly review, annual restore test, quarterly section review.

---

## The two screens

**Per client: the datasheet.** Everything that client's plan buys, in plan
order. Each row: what it is, how often, when it last happened, how we know,
and whether it is in date. Four counts across the top, kept apart. This is
what a vCIO opens before a quarterly review, and it is the answer to "are we
doing what they pay for".

**Across clients: what is due.** The same data pivoted by date, the way the
plans worklist pivots the matrix.

> 11 quarterly security reviews due this month, 3 overdue.
> 42 clients have no restore test on record, ever.

That second line is the one that will sting, and it is the reason to build
this.

---

## Where it must not go

The guide's language rules apply to a screen as much as to an email. Section
2 lists the prohibited words plainly: compliance readiness, security posture,
ensure compliance, guarantee, best-practice. Section 7 says achieving and
maintaining compliance is a service, not a product.

A green tick beside "Security Compliance Management" is a compliance claim
whether or not anybody meant it as one. So:

- No score, no percentage, no rating, no traffic light that aggregates.
- The vocabulary is **done, when, and how we know**.
- The datasheet describes what Lindentech did. It never describes the client
  as compliant, secure, or at risk.

---

## Build order

1. **The catalogue and the derivation.** Commitments, and which clients have
   them, read off the plan matrix. No evidence yet. This alone produces a
   datasheet where every row reads "nothing recorded", which is already true
   and already useful, and is the test of whether the order is right.
2. **Manual confirmation with a link.** Now a person can record a review and
   the screen says who and when.
3. **Halo evidence rules.** The biggest win for the least work.
4. **Ninja measurements.** Patch compliance, reboot age, backup status.
5. **The rest**, as each connector lands.

**Where licences go in this order.** The licence catalogue from
`LICENCES.md` is worth doing beside step 1, not after step 5. Steps 1 and 2
produce a datasheet where every grade is asserted, and a screen that only
ever shows ticks is a screen people learn to tick. One measured row changes
what the others look like. The measured version needs the ECPPro connector,
which does not exist, so the honest sequence is: catalogue and requirements
first, holdings by hand with a checked-on date, then the connector when
there is time for it.

**Two things this order deliberately does not wait for.** It does not wait
for the restore testing and security review inclusions to be added to the
matrix, because step 1 can carry commitments for inclusions that exist and
the two new ones slot in when they are agreed. And it does not wait for the
guide's own overdue review, because a datasheet showing what we are not
recording is an argument for that review rather than something that depends
on it.

---

# The glossary

The guide has a good one already: 46 acronyms, written, in Lindentech's
words, at the back where nobody looks.

Glyn, 07/12/2026: "You can even add to a glossary of terms inside the back of
this admin centre as well, which people can access as well."

A page of 46 definitions is worth very little. What makes it worth building
is the linking.

**Where it lives.** At `#/glossary`, not buried in Admin. Admin edits it;
everyone reads it. The reader is a technician at 2am who has just seen "ITDR"
in a runbook.

**In the global search.** Typing ITDR in the box at the top finds the term
itself, not only documents that happen to contain the letters.

**Auto-linked in prose.** A known term appearing in a document, an inclusion
or a standard gets a dotted underline and the expansion on hover. This is a
pure function over text with a term list, which is the same shape as
`markdown.js` and `finding.js`: a file in `public/`, imported directly by its
test. This is the part that stops the glossary being a page nobody visits,
because the glossary goes to the reader instead.

**Linked both ways.** A term can point at a domain, a system, a standard or a
plan inclusion. "EDR" points at the Huntress system record, the 24/7 Threat
Detection & Response inclusion and the Security domain. The Huntress page
lists the terms that point at it. A glossary that is a way in beats a
glossary that is a dead end.

**The job list it generates.** Scan every document, inclusion and standard
for capitalised acronyms the glossary does not define. That is a one screen
worklist, the same shape as the plans one, and it answers a better question
than "what have we defined": it answers "what are we using without defining".

**Seeding.** The 46 terms are Lindentech's, so they go in as Lindentech's
rows, not as a product default for some future tenant. Same rule as the
operations guide itself.
