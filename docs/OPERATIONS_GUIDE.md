# The Internal Operations Guide, and where it disagrees with us

Glyn handed over **Internal Operations Guide: Managed IT Services**, version
2.0, effective May 2026, 61 pages, internal use only. It is the source of
truth for how Lindentech delivers managed services: platform standards,
service scope, SLAs, escalation, security response, and the products and
packages we sell.

**It is about Lindentech, not about VersionFour's customers.** Glyn,
07/12/2026: "It is not meant for other MSPs if we make this product as they
will have their own plans and inclusions. This is to help you help me
document the plans, inclusions etc." So nothing in this file becomes a
seeded default for another tenant. It is input to Lindentech's own rows.

Read with `BUILD_PHASES.md` for what is built and `STANDARDS.md` for the
standards model.

---

## What the guide contains

| Section | What it covers | Owner | Review |
|---|---|---|---|
| 1 | Managed Service Standards: the baseline platform, monitoring, patching | Service Delivery Manager | Quarterly |
| 2 | vCIO Services: the seven services and where consulting begins | vCIO Lead | Semi-annually |
| 3 | Helpdesk Incidents: priorities, SLAs, escalation, MI playbook, PIR | Service Desk Manager | Quarterly |
| 4 | Helpdesk Service Requests: standard changes, approval matrix | Service Desk Manager | Quarterly |
| 5 | Security Incident Response: tiered cyber model, triage, handover | (no owner listed) | (no cadence listed) |
| 6 | Cyber Security Products: the standalone licences we resell | Cyber Security Lead | Quarterly |
| 7 | Cyber Security Packages: Essentials, Advanced, Ultimate | Cyber Lead + Sales Lead | Semi-annually |
| - | Glossary, approval and priority matrices | Service Delivery Manager | Annually |

Also: an operational tooling reference, operational health metrics, service
desk performance metrics, security stream metrics, five customer
communication templates, and a 46 term glossary.

---

## The twelve things that look off

Each one is a question for Glyn, not a change anybody should make on my say
so. Numbered so they can be answered by number.

**All twelve are answered as of 7 December 2026.** Four were settled in
Glyn's first reply (1, 5, 6, 10); the remaining recommendations were
approved in his second (2, 3, 4, 7, 8, 9, 11). 12 is a fact rather than a
question. What was actually done, and what is still waiting, is in the
worklist below.

Answer 5 raised a design question of its own, about how a licence like
Business Premium relates to a plan and to an inclusion. That is worked out
separately in `LICENCES.md`.

### 1. The three MSP plans have the three security packages baked into them

The guide (Section 7) describes Essentials, Advanced and Ultimate as a
separate ladder that "sits alongside (and on top of)" the managed service,
and says "this is the path most clients move along".

The plan matrix in VersionFour says something different. Line up the Security
group against the three current plans and the tiers fall out exactly:

- **MSP Core** carries Backup Monitoring, MFA, Endpoint Protection, Email
  Security and Security Awareness Training. That is Essentials.
- **MSP Complete** adds Identity & Access Security, Microsoft 365 Security
  Management, Advanced Access Controls, 24/7 Threat Detection & Response and
  ITDR. That is Advanced.
- **MSP Complete + Governance** adds Password Management, Application
  Control, Privileged Access Management, Vulnerability Management, Security
  Compliance Management, Cyber Risk Management and Security Incident
  Readiness. That is Ultimate.

So either the packages have been folded into the plans since May and the
guide is out of date, or the matrix is wrong. One of the two documents is
going to be quoted at us by a client.

> **Answered, 7 December 2026. The matrix is right and the guide is out of
> date.** Glyn: "our plans are cyber first. We break up the sections in
> security and managed services, but the exact layout we have in plans is
> right."
>
> So the three Cyber Security Packages no longer exist as a separate ladder.
> They are the security half of the three MSP plans, and cyber is the thing
> the plans are organised around rather than an upsell beside them. The four
> matrix groups (Managed Services, Security, Reporting & Advisory, Optional
> Add-ons) are the correct structure and nothing in the matrix needs moving.
>
> **Consequence for Section 7 of the guide.** It describes a product we no
> longer sell that way. Rewriting it is Lindentech's job, not VersionFour's,
> but until it is rewritten the guide and the plan matrix disagree in public
> and the guide is the one a client has seen.

### 2. Three different lists of fourteen technology domains

The guide says every ticket is categorised against "one of the fourteen
Technology Domains" and lists them. VersionFour files documents and standards
by fourteen technology domains and `app.js` says they are "the same fourteen
the standards use". They are not the same fourteen.

| In the guide, not in VersionFour | In VersionFour, not in the guide |
|---|---|
| Governance & Service Management | Print Management |
| Microsoft 365 & Collaboration | Business Collaboration Platform (same thing, different name) |

And Halo, which the guide names as where the categories are maintained, has
neither list. A read of `/Category` returned **at least 44 distinct level one
values** in the first 177 rows before the response truncated, including:

> AI & Automation, Account Management, Accounts & Finance, Administration,
> Backup & DR, Business Apps, Cloud Platforms, Devices & Hardware Lifecycle,
> Domains & Hosting, Endpoints, Governance & ITSM, Hardware, Hardware
> Lifecycle, Identity & Access, Junk, Lead, MDM, Maintenance, Malicious Code,
> Managed Services, Management, Marketing, Microsoft 365, Misaligned Security
> Controls, Monitoring, Must Categorise, Network, Network Vulnerability, New
> Development, Offboarding, Onboarding, Other, Partners, Patch Management,
> Patches, People & Culture, Phishing Attack, Phishing simulations, Poor
> Security Practices, Post-incident review, Power BI, Procurement, Project,
> Project Admin

Some of that is other ticket types doing their own thing, which is fine. But
`Hardware`, `Hardware Lifecycle` and `Devices & Hardware Lifecycle` are three
names for one idea, `Patch Management`, `Patches` and `Maintenance` overlap,
and `Must Categorise` and `Junk` are the sound a taxonomy makes when nobody
owns it.

**This one matters most.** The domain list is the spine of the guide's
reporting, of VersionFour's filing, and of Halo's categorisation. Three
versions of the spine is three versions of every report.

> **Recommendation: change VersionFour's list to match the guide's, and do
> it this month.**
>
> I checked production before recommending this, because the cost of
> changing the list depends entirely on what is already filed against it:
>
> - **No documents are filed by domain at all.** Both universal documents
>   are unfiled. Every client document is unfiled.
> - **Only 5 of the 14 domains carry standards.** Identity and Access
>   Management 1, Endpoints 8, Network and Internet 11, Servers and Core
>   Infrastructure 9, Security 2. That is all 31.
> - **Print Management has nothing in it**, and neither do Cloud Platforms,
>   Business Collaboration Platform, Business Applications, Backup and
>   Disaster Recovery, Monitoring and Operations, Voice and Unified
>   Communications, Devices and Hardware Lifecycle, or AI and Automation.
>
> So the two changes that bring us into line with the guide cost nothing
> today: add **Governance & Service Management**, and rename **Business
> Collaboration Platform** to **Microsoft 365 & Collaboration**. Dropping
> **Print Management** costs nothing either, though leaving it is harmless.
>
> Every one of those gets expensive the moment documents start being filed,
> which is the next thing we are going to do.
>
> **Halo is the slow half and does not block this.** Its 44 plus level one
> values are not going to collapse into fourteen on a Tuesday, and some of
> them are other ticket types legitimately doing their own thing. The fix
> there is a mapping, not a purge: each Halo category points at one of the
> fourteen, and the ones that point nowhere (`Must Categorise`, `Junk`) are
> the worklist. That mapping is work VersionFour can hold, and it is the
> same shape as the system mapping already built.

### 3. Four systems we run are not in the guide at all

The guide's Operational Tooling Reference lists fourteen tools. These are in
VersionFour's systems list and nowhere in the guide:

- **ConnectSecure**, which is vulnerability scanning, patching and compliance
  across client environments. The guide says vulnerability management is
  "Defender vulnerability management with remediation tracking" at Advanced
  and "continuous vulnerability management" at Ultimate. If ConnectSecure is
  now doing that job, Section 7's product table is out of date.
- **EasyDMARC**. The guide never mentions DMARC, SPF or DKIM anywhere. The
  plan matrix has a "Domain Authentication (DMARC)" inclusion, and it is the
  one row nobody has decided on any of the three plans.
- **ECPPro**, the Microsoft 365 and Azure tenancy and billing portal.
- **Meraki** and **Unifi**. The guide says "firewall, switching and access
  points connected to Ninja" and never names a vendor. Both are systems here
  and both are planned connectors.

> **Recommendation: change nothing here, and let the guide catch up.**
>
> All four are real and running. VersionFour is right and the guide is
> behind, which is the same verdict as question 1 and for the same reason:
> the guide is a May snapshot.
>
> Two of them are now settled by your other answers. **ConnectSecure** is
> confirmed by answer 10 as what replaced Compliance Manager, and it is
> very likely also doing the vulnerability management the guide credits to
> Defender, which makes Section 6's product table wrong in two places at
> once. **EasyDMARC** is still waiting on one decision: whether Domain
> Authentication is in the plans at all, and on which ones. It is the only
> inclusion with nothing decided on any plan.
>
> The thing worth doing in VersionFour is smaller than a guide rewrite:
> write the purpose on each of these four system records so that when the
> guide is next reviewed, the list of what we actually run is sitting
> somewhere a person can read it.

### 4. Five tools in the guide are not systems in VersionFour

ThreatLocker, Keeper, Access4 Partner Portal, NBN Business Portal and
Zettagrid VDC Console are all in the guide's tooling reference. None of them
exists as a system record, so nothing can be filed against them, no standard
can name them, and the Application Control and Password Management
inclusions point at nothing.

> **Recommendation: add two of them, and treat the other three as a
> different kind of thing.**
>
> They are not all the same sort of entry. **ThreatLocker** and **Keeper**
> are platforms Lindentech operates on a client's behalf, and each is the
> thing behind a named inclusion: Application Control and Password
> Management respectively. An inclusion that points at nothing is precisely
> the failure this product exists to prevent, so those two should be system
> records whether or not anything else changes.
>
> **Access4 Partner Portal**, **NBN Business Portal** and **Zettagrid VDC
> Console** are supplier portals. We log into them; we do not run them for
> a client, and no inclusion depends on them. They belong in the tooling
> reference where they already are, and making them systems would put three
> rows on the systems screen that nobody will ever file a document against.
>
> **One question back, before I add anything.** The guide is seven months
> old and answer 10 has already retired one of its products. Are
> ThreatLocker and Keeper still in use, or have they gone the way of
> Compliance Manager? I will not create system records for tools we have
> stopped paying for.

### 5. Microsoft Defender is not a system either

The guide leans on Defender harder than almost anything else: Defender for
Business, Defender for Endpoint P1 and P2, Defender for Office 365 P1 and P2,
ASR rules, Defender vulnerability management, device compliance baseline.
Production has no Defender system record at all.

(The local development database has "Microsoft Defender for Endpoint P1" and
"Microsoft Defender for Office 365 P1" and production does not, which is its
own small problem: the two have drifted.)

> **Answered, 7 December 2026. Defender is a licence, not a system, and
> that is why it does not fit.** Glyn: "Business Premium is the baseline we
> will push and you need Business Premium to be on our cyber plans, or the
> addons for defender etc. Defender is a licence, but is needed to deliver
> email security etc. So, not sure best way to map that or link it."
>
> This is the right instinct and it explains the whole question. A system
> is a console somebody logs into. A licence is an entitlement a client
> either holds or does not. Defender is the second kind: there is no
> Defender portal we administer per client in the way there is a Ninja or a
> Halo, and forcing it into the systems list would have made the systems
> list mean two different things.
>
> So the answer to question 5 is **do not create a Defender system record**,
> and the two in the local database should be deleted rather than copied up
> to production. They are the drift, not the fix.
>
> What replaces them is a licence model, which does not exist yet.
> `LICENCES.md` works out the shape: a licence can contain other licences
> (Business Premium contains Defender for Business, Defender for Office 365
> P1, Entra P1 and Intune), a plan can require one to be eligible, and an
> inclusion can be delivered by one. "Business Premium, or the add-ons"
> then falls out of the containment rather than needing a rule of its own.
>
> The reason this is worth building rather than writing in prose: a licence
> requirement is **checkable**. ECPPro knows what every tenant holds. That
> makes "the client is licensed for what we sold them" a measured fact in
> the datasheet rather than an assumption, and it is the only inclusion
> precondition in the whole plan matrix that a connector could verify on
> its own.

### 6. Microsoft Intune is a system here and is not in the guide

The reverse of the above. Intune is in VersionFour's systems with the purpose
"Device management, compliance and deployment". The guide's endpoint baseline
is Ninja plus Defender for Business, and Intune appears nowhere. Either the
standard build has moved to Intune since May, or Intune is not actually part
of it.

> **Answered, 7 December 2026. The standard build has moved.** Glyn: "We
> would setup Intune and Autopilot as standard for workstation setups, so
> would push people to that."
>
> So Section 1's endpoint baseline is out of date. The standard workstation
> build is now Intune and Autopilot, with Ninja for monitoring and
> management rather than for provisioning.
>
> **Two consequences worth acting on.**
>
> Intune stays a system, because it is a console we administer per tenant,
> which is exactly the distinction answer 5 just drew. But Intune is also
> an entitlement carried by Business Premium, so it appears in both models,
> once as a system and once as a licence. That is correct rather than
> duplication: the console is the thing we log into, the licence is the
> thing the client has to hold before we can.
>
> Endpoints already carries 8 of the 31 standards, more than any domain
> except Network. None of them is an Autopilot enrolment standard or a
> device compliance baseline, and those are the two most written-down parts
> of a standard build. They are the obvious next standards to write, and
> Section 1 plus the Intune baseline is the source text.

### 7. Restore testing is sold and is not an inclusion

The guide promises an **annual restore test** at Essentials and **quarterly
restore testing** at Advanced and Ultimate. Section 1 says restore capability
is "verified at onboarding, not assumed" and Section 2's operational metrics
include "backup restore verification, restore evidence in Halo".

The plan matrix has **no restore testing row at all**. "Backup Monitoring" is
there, included on all three, and monitoring a backup is not testing a
restore. This is a promise a client could hold us to that does not appear
anywhere in what we say we sell.

> **Recommendation: add one inclusion, Restore Testing, included on all
> three plans, and let the cadence differ rather than the inclusion.**
>
> The guide already sells it on all three, so this is not a new promise. It
> is writing down one we have already made.
>
> The obstacle is that the matrix cannot say it properly. A cell holds
> `Y`, `N`, `addon`, `payg` or `project`, and the guide's actual promise is
> **annual** on the entry tier and **quarterly** above it. Three plans with
> a `Y` in every cell would be true and would lose the only part a client
> cares about.
>
> Two ways out, and I prefer the second:
>
> 1. Three separate inclusions, Annual Restore Testing and Quarterly
>    Restore Testing, with the right one ticked per plan. Honest, but it
>    puts the plan structure inside the inclusion name, and that is how a
>    matrix ends up with forty rows that are really twelve.
> 2. **One inclusion with a cadence per plan.** This is the `cadence` field
>    already designed in `SERVICE_ASSURANCE.md`, and restore testing is the
>    case that proves it is needed. The matrix answers *whether*; the
>    cadence answers *how often*; the datasheet answers *and did it
>    happen*. Question 9 is the same problem and the same fix.
>
> This also happens to be the single highest value row in the datasheet.
> The guide already says restore evidence is recorded in Halo, which means
> the evidence exists and nobody is counting it, and "42 clients have no
> restore test on record, ever" is a sentence this product should be able
> to produce.

### 8. Business continuity planning is sold and is not an inclusion

Same shape. Ultimate includes "business continuity planning support". There
is no BCP row in the matrix.

> **Recommendation: add Business Continuity Planning Support to MSP
> Complete + Governance only, and to nothing else.**
>
> Answer 1 settled that Ultimate is now MSP Complete + Governance, so the
> guide has already told us which plan it belongs on. The word in the guide
> is "support", not "planning", and that distinction should survive into
> the inclusion text: we help a client build and maintain a continuity
> plan, we do not author their business continuity strategy. Section 2's
> STOP HERE boxes are the out-of-scope half and they are already written.
>
> Lower priority than 7. This one is sold to a smaller number of clients
> and is advisory work a vCIO is already doing, whereas restore testing is
> sold to every client on every plan and is technical work nobody is
> counting.

### 9. The security review cadence has three answers

The guide's tier comparison lists three separate rows: annual 2 hour security
review, 6 monthly 2 hour security review, and quarterly 2 hour security
review. The body text only ever describes the quarterly one, at Advanced and
above. The matrix has one row, "Quarterly Security Review", not on Core and
on the other two.

So the annual and six monthly variants either exist and are unsold, or are
leftovers from an older tier structure.

> **Recommendation: one inclusion called Security Review, on all three
> plans, with the cadence carried per plan.**
>
> Exactly the same fix as question 7, which is why the two should be
> decided together. Annual on MSP Core, six monthly on MSP Complete,
> quarterly on MSP Complete + Governance. That is what the guide's tier
> comparison table already says, read as one service at three intensities
> rather than as three services.
>
> The alternative, which is what the matrix does today, is to put
> "Quarterly" in the inclusion name and leave it off Core. That is not
> wrong, but it says Core clients get no security review at all, and the
> guide says they get an annual one. Today's matrix therefore undersells
> Core and the guide oversells it, which is the worst of both.
>
> **Caveat I cannot resolve.** I do not know whether the annual and six
> monthly reviews are actually being held. If they are not, then fixing
> this by writing them into the matrix makes a promise we are not keeping,
> which is worse than the current state. That is the argument for building
> the datasheet before widening the matrix, not after.

### 10. "Compliance Manager" is not named

Section 6 lists Compliance Manager as a "Lindentech-resold compliance
platform" for ISO 27001, SOC 2 and Essential 8. It is the only product in the
whole guide whose vendor is not named. If that is ScalePad ControlMap, the
guide should say so, and it should be a system here, because the Security
Compliance Management inclusion has nothing behind it otherwise.

> **Answered, 7 December 2026. It is gone.** Glyn: "Compliance Manager is
> no longer in play, we will use ConnectSecure I believe."
>
> So Section 6's Compliance Manager row describes a product we no longer
> resell, and the unnamed vendor turns out to be the reason: it was never
> firmly one thing.
>
> **ConnectSecure already exists as a system here**, which is question 3's
> list from the other direction: the thing the guide is missing is the
> thing that replaced the thing the guide has. The Security Compliance
> Management inclusion should point at ConnectSecure, and so should
> Vulnerability Management, since the same platform is doing both jobs.
>
> The "I believe" is doing some work in that sentence and I have not
> treated it as settled. Before the inclusions are pointed at
> ConnectSecure, it is worth confirming that it is carrying the ISO 27001,
> SOC 2 and Essential 8 reporting the guide promises at Ultimate, and not
> only the vulnerability half. If something else is doing the compliance
> frameworks, that is a system we have not recorded.

### 11. Section 5 has no owner and no review cadence

The Document Control table lists an owner and a review cadence for every
section except Section 5, Security Incident Response. Section 5 is the one
with the tiered cyber model, the containment authority rules and the
evidence preservation rules. It is also the section most likely to be read
under pressure by somebody who has never read it before.

Given the guide also records that Lindentech runs with a single Security
Engineer today, and that the model is written forward for a team that does
not exist yet, the section with no owner is the section describing a
structure nobody is yet staffed to run.

> **Recommendation: give it the Cyber Security Lead and a quarterly
> cadence, matching Sections 1, 3, 4 and 6.**
>
> Section 6 is already owned by the Cyber Security Lead, Section 5 is the
> operational half of the same stream, and quarterly is what every other
> operational section gets. There is no case for Section 5 being reviewed
> less often than the helpdesk sections.
>
> **This is a Lindentech document-control fix, not a VersionFour change.**
> I am not going to edit the guide. But it is the one item on this list
> that costs a single table cell and removes a real risk, so it is worth
> doing before the overdue review rather than during it.
>
> Worth noticing where this lands in the product. An owner and a cadence
> on a document is precisely what VersionFour already stores: documents
> carry a review date, and the datasheet reads those dates. A guide
> section with no owner and no cadence is a row that would read "nothing
> recorded", correctly, on day one.

### 12. The guide is past its own review date

Document version 2.1, last reviewed May 2026, **next scheduled review August
2026**. It is December. Sections 1, 3, 4 and 6 are on a quarterly cadence,
which means each is two reviews overdue.

That is not a criticism of the content. It is the single best argument for
the thing described in `SERVICE_ASSURANCE.md`: a document that says it will
be reviewed quarterly, and is not, is exactly the kind of commitment nobody
notices lapsing.

---

## The twelve, as a worklist

What each one turns into, once it is agreed. Nothing here has been done.

| # | Approved | Done on 7 December 2026 |
|---|---|---|
| 1 | Yes | Nothing to change here. Section 7 of the guide is out of date; rewriting it is Lindentech's. |
| 2 | Yes | Added **Governance & Service Management**. Renamed Business Collaboration Platform to **Microsoft 365 & Collaboration**. Print Management kept, see 12 below. Halo mapping not started. |
| 3 | Yes | DMARC decided and set. The four systems keep their records; purposes still to write on Meraki, Unifi and ECPPro. |
| 4 | Yes, both still in use | **ThreatLocker** and **Keeper** created as systems and linked to Application Control and Password Management. The three supplier portals deliberately left out. |
| 5 | Yes | No Defender system created. The licence model is designed in `LICENCES.md` and is not built. The two local Defender rows are still to delete. |
| 6 | Yes | Intune and Autopilot are the standard build. The two endpoint standards are still to write. |
| 7 | Yes | **Restore Testing** created, included on all three plans, with both halves written. Cadence waits on the deploy. |
| 8 | Yes | **Business Continuity Planning Support** created, on MSP Complete + Governance only, with both halves written. |
| 9 | Yes | Quarterly Security Review renamed to **Security Review** and now included on all three plans. Cadence waits on the deploy. |
| 10 | Yes | Security Compliance Management linked to **ConnectSecure**, which is confirmed as doing ISO 27001 and SMB1001. Vulnerability Management deliberately left unlinked, see below. |
| 11 | Yes | Cyber Security Lead, quarterly. A guide fix, not a product one, so not done here. |
| 12 | Fact | The guide is four months past its own review date. |

**Two things changed in the product that were not on the list.** A period
can now be set per plan on any inclusion, which is migration 053 and what
questions 7 and 9 both needed. And **print** became a fifteenth kind of
system, migration 054, because Print Management is already one of the
fourteen technology domains and filing PrinterLogic under "Something else"
would have said otherwise.

### What is still open after all twelve

**Which system does vulnerability management.** Glyn, 07/12/2026: "I am not
confirmed what system will do vulnerability management. We need to define it
as its own, and I will select either NinjaRMM or ConnectSecure." So the
Vulnerability Management inclusion is deliberately pointing at nothing, and
that is honest rather than an oversight. Both candidates are already system
records, so it is one link when he picks.

**Print management is an add-on, with a split standard.** Glyn: "our
standard is if they have an on prem server then the server will hold that
role, else if cloud, we use PrinterLogic as a system. Not covered under
agreement it is an add on." The **Print Management** inclusion is created as
an add-on on all three plans with both halves written. PrinterLogic itself
cannot be created until migration 054 is deployed.

**Security Review on MSP Core.** This now reads as included on Core, at a
yearly cadence, where before it read as not included at all. That matches
the guide's tier table, and it is the one change on this list that widens
what Core clients are owed. If an annual review is not actually being held
for Core clients, this is a promise before it is a record.

---

## What is already here that the guide can fill

These are not problems. They are the places where the guide has the content
and VersionFour has the empty field waiting for it.

**40 of the 42 plan inclusions have nothing written about what they cover.**
The guide is the text. "IT Incident Management" has four pages behind it in
Section 3: priority definitions, SLA targets by priority and hours,
escalation tiers, what is included and what is not. That paragraph is written
and nobody has pasted it in.

**41 of the 42 have nothing written as out of scope.** The guide is unusually
good at this. Almost every service in Sections 2, 3 and 4 has an explicit
"Not Included" column, and Sections 2 and 5 have STOP HERE boxes listing what
to escalate. That is the out-of-scope half, already written, in Lindentech's
own words.

**The 31 standards cover 5 of the 14 domains.** Identity and Access
Management, Endpoints, Network and Internet, Servers and Core Infrastructure,
and Security. Section 1's Standard Platform Components is a checklist of
exactly the kind of thing a standard is, across identity, endpoint, patching,
backup, email and network, and the backup and email ones have no standards
behind them yet.

**The Security tab's manual capture has a source.** The responsibility,
coverage and client-response fields built on 07/12/2026 were built for
exactly the facts Sections 6 and 7 record: which product, whose job, which
tier it comes with.

**The glossary exists and is good.** 46 acronyms, already written, already
in Lindentech's words. See `SERVICE_ASSURANCE.md` for where it should live.

---

## What I have not done

Superseded. Everything above was a question until Glyn answered all twelve
on 7 December 2026, and the worklist records what was then changed in
production on his yes.

**Still not done, and each still his call:** the Halo category mapping,
which system does vulnerability management, the purpose text on Meraki,
Unifi and ECPPro, the two endpoint standards, deleting the two Defender rows
from the local database, and the whole licence model in `LICENCES.md`.

**Not done because it is not ours:** the guide itself. Sections 1, 5, 6 and
7 are all now known to be wrong in named ways, and rewriting them is
Lindentech's job.

The one thing I did do, because he asked for it on 07/12/2026, is set the
**type** on all fourteen systems. I deliberately left the **area** blank on
every one: whose area a system is, is a fact about how Lindentech is
organised, and I would have been inventing it.
