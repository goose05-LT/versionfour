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

### Three overlaps worth settling before any weighting

Weighted scoring makes an overlap worse than untidy. It double counts.

- **Endpoints vs Devices and Hardware Lifecycle.** "Device health and
  lifecycle" is currently scored under Endpoints while a whole domain carries
  the same name
- **Identity and Access Management vs Security.** MFA and Conditional Access
  could sit in either
- **Business Collaboration Platform** is a domain, and is also the subject of
  a standard inside Identity and Access Management

Each needs to live in exactly one place, or a client is penalised twice for
one gap.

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
```

Everything carries `tenant_id`. The standards library is a tenant's own, not
Lindentech's baked in, because the question of selling this has already been
asked and retrofitting that is a rewrite rather than a migration.

---

## Open questions

- **The three domain overlaps above.** They have to be settled before weights
  mean anything
- **The weight scale.** 1 to 5, or points. A scale people argue about is a
  scale people use
- **Does a client see their own alignment score.** It changes the tone of
  every comment written against it
- **Does an At Risk item cap the domain.** Six satisfactory and one at risk
  reads as 85%, and "no UPS on the only host running the domain controller"
  is not an 85% kind of problem
