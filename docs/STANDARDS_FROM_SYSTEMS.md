# A standard a system can answer

Designed 25/11/2026. Not built.

Glyn: *"Standards should also be able to be added later and linked. So
if we add a standard called secure score greater than 50, we can pull
from Inforcer and automatically see if it meets standard. Not sure how
this would work dynamically for other integrations. Like what are we
linking to and how."*

That last sentence is the whole problem, and the answer is: a standard
links to a **signal**, and a signal is something a system has declared
it can measure.

---

## Half of this already exists

Migration 010 built the suggestion path in from the start, and it
should not be rebuilt:

| Column | Already does |
|---|---|
| `standards.auto_source` | which connector could answer this. Null means it stays manual |
| `assessment_items.suggested_rating` | what the machine thinks |
| `assessment_items.suggested_reason` | why, in a sentence |
| `assessment_items.suggested_at` | when it thought it |
| `assessment_items.rating` | what a **person** decided, which is a different column |

And `domain/alignment.js` already has one suggester: a standard linked
to a plan feature the client is included in suggests satisfactory,
with *"Confirm it is actually in place."*

So the shape is settled and was settled before today. **A system
suggests; a person decides.** What is missing is a second kind of
suggester, one backed by a measured number rather than by an
entitlement, because "they pay for EDR" and "their Secure Score is 61"
are not the same quality of evidence.

## What is missing: the rule

`auto_source` says *which system*. It does not say *what to measure*
or *what counts as met*. "Secure score greater than 50" is three
things: a source, a signal, and a threshold.

### A signal is declared in code, not configured

Each source's domain module exports what it can measure. Reading a
value out of a vendor payload is code, and code is where it is
testable:

```
inforcer
  secureScore            number   0 to 100
  alignmentScore         number   0 to 100, against a named baseline
  aligned                boolean  Inforcer's own threshold, not ours
  recentChanges          number   policy changes detected recently
  lastBackupAt           date     when policies were last backed up

huntress
  edrActive              boolean  the product is on for this client
  agentsWithoutEdr       number   machines present and unprotected
  quietAgents            number   not called home in 7 days, our threshold
  satLearners            number

easydmarc
  sendingDomainsEnforced number   at reject or quarantine
  allSendingEnforced     boolean
  dmarcCompliance        number   percent, over a stated window
```

That list is the seam. **Adding an integration adds signals; it does
not touch the standards machinery.** Same shape as the connector
registry and `feature_sources`, for the same reason.

A signal declares its key, a name a person reads, its type, its unit,
and how to read it from that source's stored reading. Nothing else.

### A rule is stored on the standard

```
standard_signals (
  tenant_id, standard_id,
  source, signal_key,
  rule jsonb,
  created_by, ...
)
```

One signal per standard. Two systems answering one standard needs a
rule for disagreement and there is no honest one, which is the same
conclusion `feature_sources` reached this afternoon.

### The rule has one shape per signal type

Not a scripting language. Three shapes, finite and testable:

**number**. Two thresholds, because a standard has three ratings:

```json
{ "satisfactoryAtOrAbove": 50, "needsAttentionAtOrAbove": 30 }
```

Secure Score 61 is satisfactory, 40 needs attention, 12 is at risk.
Either threshold may be inverted for a signal where lower is better,
such as `agentsWithoutEdr`:

```json
{ "satisfactoryAtOrBelow": 0, "needsAttentionAtOrBelow": 2 }
```

**boolean**. Which rating each way:

```json
{ "whenTrue": "satisfactory", "whenFalse": "at_risk" }
```

**date**. How fresh is fresh enough:

```json
{ "satisfactoryWithinDays": 7, "needsAttentionWithinDays": 30 }
```

## The rules that keep it honest

**A missing reading is not a rating.** No reading, client not joined,
sync never run: all of them produce **no suggestion at all**, never
"at risk". The assessment item stays null, which already means nobody
has looked. This is the single most important line in the design and
the easiest one to get wrong, because a null compares as less than
fifty.

**The suggestion says where it came from and when.** `suggested_reason`
becomes something a person can check: *"Secure Score 61, read from
Inforcer on 25/11. The standard asks for 50."* Not "passed".

**A person still decides.** The rating column stays separate. What
changes is that confirming should be one click, not a form, and a
whole assessment of confirmable suggestions should be confirmable in
one go, the way the Huntress joins are.

**A threshold that is ours says so.** Inforcer publishes
`alignedThreshold` per baseline, so `aligned` is their line. Huntress
publishes nothing about quiet agents, so seven days is ours. The
screen should not present those two with equal confidence.

**The standard is frozen into the assessment, as it already is.**
`title_at_time`, `weight_at_time` and the rest exist so editing a
standard in January does not rewrite November. A rule needs the same
treatment: the threshold that was applied, stored on the item.

## The three buttons

Glyn asked for the assessment to be three buttons. Today there are
four ratings: satisfactory, needs attention, at risk, and not
applicable, plus null for nobody has looked.

The three buttons are the three ratings. **Not applicable is not a
fourth button**, it is a different kind of answer: it takes the
standard out of the score rather than scoring it, and it belongs
somewhere quieter with a reason attached, the same way a plan
inclusion override does.

Null stays as the absence of an answer and never gets a button,
because a button for "I have not looked" is a button nobody presses.

## What this does not solve

**Inforcer assessments are an action, not a read.** `INFORCER.md` has
the detail: a check result can only be had by running the assessment,
and there is no GET of a past run. So Inforcer's CIS and Essential 8
check results cannot feed a signal that refreshes nightly. Secure
Score, alignment and drift can, because they are on the tenant list.

That is a real boundary and it splits the Inforcer work in two: the
cheap signals now, and the check results as something a person
triggers later, if at all.

**The remediation side is still open.** `INFORCER.md` records that
each Inforcer check carries a severity, a rationale, an operational
impact and remediation written in markdown. That is most of what
`KNOWLEDGE_BRIEF.md` asks for, and where it lands is a separate
decision from this one.

## Open questions

1. **Does a confirmed suggestion need a person at all for some
   standards?** "Secure Score above 50" is not a judgement call. There
   may be a class of standard where the measurement *is* the answer,
   and pretending a person added something would be theatre. If so it
   is a flag on the standard, not a default.
2. **Where does the rule get edited?** On the standard, next to
   `how_to_assess`, is the obvious place.
3. **What happens to an old assessment when a threshold changes?**
   Nothing, if the rule is frozen onto the item like the weight is.
4. **One signal per standard, or several?** One, unless there is a
   real case. Two is a disagreement with no honest resolution.

---

# Built 25/11/2026

Migration `038_standard_signals.sql`, and nothing in migration 010 was
changed: `auto_source`, `suggested_rating`, `suggested_reason` and
`suggested_at` were already right.

## What went in

**`standard_signals`**, one row per standard: the source, the signal
key, and the rule as jsonb. One signal per standard, enforced by a
unique index, because two systems answering one standard needs a rule
for disagreement and there is no honest one.

**`assessment_items.suggested_signal`**, frozen. The source, the
signal, the value, when it was read and the rule applied, all in one
column because it is one statement. `weight_at_time` exists so
editing a standard does not rewrite November's assessment; a
threshold needed the same treatment, or raising the bar from 50 to 70
would turn last quarter's satisfactory into an at risk after the
fact.

**`domain/standardSignals.js`**, the catalogue and the rules. Seven
signals today, all of them things something already stores a reading
for:

```
huntress    edrActive, agentsWithoutEdr, quietAgents, satLearners
easydmarc   allSendingEnforced, sendingDomainsNotEnforced, dmarcCompliance
```

**Inforcer's are deliberately absent.** A signal nothing stores a
reading for would let somebody point a standard at it and get
permanent silence, which looks identical to a broken sync. They go in
with the connector.

## The line the whole thing turns on

A missing reading produces **no suggestion**, never "at risk". Not
joined, never synced, a reading shaped differently from what the
signal expected: all of them leave the item null, which already means
nobody has looked.

This is tested twice: in the unit tests, and against the real stack
by deleting the reading and starting an assessment, which produced
nought suggestions rather than an at risk. `null < 50` is true in
every language anybody would reach for, and that is the single way
this feature could have started lying.

## Two more refusals

**A rule that could never produce a rating is refused when it is
written**, not when a sync runs. Needs attention above the
satisfactory mark would make the middle band unreachable; one
threshold with no second gives two ratings out of three; a rule that
goes both ways at once is nonsense. All three are refused by the
route with a sentence.

**A client with no sending domains is not fully enforced.** Vacuous
truth is still a lie on a client page, so `allSendingEnforced` reads
null rather than true.

## What a suggestion says

> Machines with no EDR installed: 2 machines, read from Huntress on
> 25/11/26. The standard asks for 0 or fewer is satisfactory, 2 or
> fewer needs attention. Confirm it.

The measurement, the source, the date and the threshold, so it can be
checked without opening the vendor. Not "passed".

## A measurement beats an entitlement

Where a plan inclusion and a measurement both suggest, the
measurement wins. Being on a plan that includes EDR and Huntress
reporting it is off are not the same quality of evidence.

## Still to do

- The date rule shape is designed and not built, because no signal is
  a date yet. Inforcer's `lastBackupAt` will be the first.
- Confirming a suggestion is still one click per row. The Huntress
  joins got a bulk confirm this morning for exactly this reason, and
  an assessment wants the same.
- Not applicable still shares the rating control rather than sitting
  somewhere quieter with a reason.
