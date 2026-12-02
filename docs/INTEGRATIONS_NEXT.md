# The next phase of integrations, and documentation that fills itself

Planned 02/12/2026, **not built**. Glyn's words, on handing over the
Cyber-First Client Onboarding Playbook v2.0 (June 2026):

> "One thing I would like to do with auto documentation is around our
> integrations and plans like we said. So, if they on this plan they
> get this, which updates their security module etc. Now, if that
> comes from say Huntress, but there is not mapping between the client
> and the Huntress Integration it will flag as not confirmed. If there
> is a mapping and they dont have the EDR product or something then it
> would flag as not configured."

> "Any way that is my integration wish list for the next phase of
> development once I sign off on the documentation."

So: nothing here is started, and nothing should be until documentation
is signed off.

---

## 1. Documentation that fills itself

### The chain already exists

This is not a new idea in the codebase. It is the Security section's
machinery, pointed at documentation. Every join it needs is already a
table:

```
plan  --(plan_features, an inclusion)-->  feature
feature  --(feature_sources)-->           a vendor signal
client  --(client_links)-->               that vendor's organisation
                                             |
                                             v
                                   what the screen may claim
```

`domain/huntressCoverage.js` already works out the answer and already
distinguishes the two states Glyn named. His "not confirmed" is
`notJoined`. His "not configured" is `inactive`. The work is not
inventing this; it is extending it from plan features to documentation
fields without growing a third way of doing the same thing.

### Seven states, because they are seven different facts

A documentation field that claims to know about email security can be
wrong in six distinct ways, and the honest-data rule says they must
never render the same.

| State | What it means | Whose problem |
|---|---|---|
| **Hand-written** | A person typed it. | Nobody's. It wins. |
| **Not expected** | The client's plan does not include this. | Nobody's. Not a gap. |
| **Not mapped** | The plan includes it, nobody has said which vendor signal answers it. | Ours, in setup. |
| **Not confirmed** | Mapped, but this client is not joined to that vendor. We cannot tell. | Ours, in mapping. |
| **Not synced** | Joined, never fetched, or the fetch failed. | Ours, in the sync. |
| **Not configured** | Joined, fetched, and the vendor says the product is not on. | **The client's. A real finding.** |
| **In place** | Active, with the count and when it was read. | Nobody's. |

Only one of those seven is a statement about the client. The other six
are statements about us, and a screen that renders them as one red
cross has told a technician the client is unprotected when the truth
is that nobody finished the mapping.

### Where it attaches, and the trap

There are already **two** field-source mechanisms in this codebase:

- `asset_field_sources`: which vendor field answers an asset field.
- `feature_sources`: which vendor signal answers a plan feature.

They are deliberately the same shape, and the comment at the top of
`featureSourceStore.js` says so. **A third one for documents would be
the drift.** Whatever this becomes, it is one mechanism with three
subject types, not three mechanisms.

And a document today has no fields. It has `body.sections` (prose) and
`body.prerequisites` (a list). "Email security: Microsoft Defender for
Office 365 P1, active, read 2 Dec" is not prose and must not be stored
as prose, because prose cannot carry a state, a source and a fetched
time, and a sentence a sync rewrites is a sentence nobody can trust
they wrote.

So the first question of this phase is not which vendor to add. It is:
**what is a documented field, and is it the asset field in a different
hat?** Answer that before writing a connector.

### Hand-written beats imported, here most of all

Glyn: *"Can add manually, but it will auto get updated if on this
plan."*

The rule does not bend: **imported never silently overwrites
hand-written.** So a field carries both, not one:

- what a person typed, and when,
- what the vendor says, and when it was read.

When they agree, the screen shows one line and names the system of
record. When they disagree, that is a **conflict for a person to
resolve**, exactly as the client import already does. The import does
not win by being newer.

### What this breaks, and must not

Glyn, in the same message:

> "Make sure as well when you design something, you understand the
> holistic impact to everything. Since everything is connected in such
> a way i.e. a document can link to a plan, a plan to a system etc, we
> need to ensure when we add new features we do not break things."

Four things this would break if built carelessly. All four are real,
and three of them were created by work that landed in the last week.

1. **Document reviews would all go stale overnight.** Migration 045
   records which `version` of a document was reviewed, and
   `reviewIsStale()` says a review is about older words once the
   document moves past it. A nightly sync that bumps `version` on
   every document carrying a derived field marks every review in the
   system stale by morning, and the flag stops meaning anything. A
   derived value must either not live in `body`, or not bump
   `version`. Decide which before the first sync runs.

2. **A sync is not a review.** Review dates move because somebody read
   the document and said it was still right. An import must never
   touch `review_due`, and the review dialog must not count a
   freshened field as "still current". A document whose EDR line
   auto-updated is not a document anybody has read.

3. **Optimistic concurrency against a technician.** Every document
   write goes through `UPDATE ... WHERE version = $2` and raises a
   `ConflictError`. A sync holding a stale version at 3am will either
   fail silently or clobber somebody's 2am edit, depending on how it is
   written. It has to be the first, loudly, and the failure has to
   reach the sync run record rather than a swallowed catch.

4. **Links and derivations disagreeing.** A document can already link
   to a `plan_feature` and to a `system` (`domain/links.js`). If a
   field is derived from a feature, the link and the derivation are two
   statements about the same relationship, kept in two places. One of
   them has to be the truth and the other has to be drawn from it.

A fifth, smaller: `client_inclusions` can put a client on more than one
plan, and `planMatrix.strongest()` already decides which answer wins.
Documentation must use that function and not re-derive the rule, or the
Security section and the document will disagree about the same client.

---

## 2. The wish list

Glyn's, in his own words, 02/12/2026.

### Access4, for voice

A category VersionFour does not have. `kind: 'voice'` is new; the
catalogue has `psa`, `security`, `rmm` and `network`.

### Quotory, for quoting

The internal Lindentech app, already named in the codebase: migration
010 says *"Quotory is a later connector"* against the standards
exception table's quote field.

Glyn: *"it will be our internal app Quotory which will be linked to
recommendations, initiative and roadmap where we can add quote from
there so you can see any live in flight."*

Note what that asks for, which is more than a read: a **quote in
flight** is a live state, and "add quote from there" is a link out to
Quotory with context, not a write into it. VersionFour stays read-only;
the button hands off.

Recommendations and the roadmap are themselves unplaced, see
`BUILD_PHASES.md`, *"Still to place: recommendations and the client
roadmap"*. Quotory lands after they do, not before.

### Otter, for meeting notes

Glyn: *"I would think Otter ai for account managers to be able to link
their meeting notes, or is that the other way around."*

**Open question, and it is the right one to ask.** Two readings:

- *Otter into VersionFour*: a client page lists the meetings held with
  that client. Needs a client-to-Otter-meeting join, which Otter cannot
  give us reliably; its meetings are keyed on who attended.
- *VersionFour out to Otter*: an account manager pastes a link, as a
  `kind: 'url'` link on the client. That is **already possible today**
  and costs nothing.

The second is free and the first is a connector. Start with the second,
and see whether anybody wants the first.

---

## 3. Gap analysis against the playbook

The playbook's Appendix A is the authoritative stack. Nineteen rows.
Here is every one against what VersionFour can read today.

### Built and reading

| Playbook row | Vendor | Connector |
|---|---|---|
| Security Awareness Training | Huntress | **huntress**, built |
| Endpoint Detection & Response | Huntress EDR | **huntress**, built |
| Identity Detection & Response | Huntress ITDR | **huntress**, built |
| Managed SIEM | Huntress | **huntress**, built |
| (Halo: customer, contract, invoice) | Halo | **halo**, built |

`domain/huntressCoverage.js` already covers EDR, SAT, ITDR, Identity
Posture and SIEM: five of the playbook's rows from one connector that
exists. The Compliance & Governance tier is nearer than it looks.

**EasyDMARC is built and is not in the playbook at all.** Either the
playbook is missing a row Lindentech sells, or we built a connector for
something that is not in the stack. Worth settling, not guessing.

### Catalogued, not built

| Playbook row | Vendor | State |
|---|---|---|
| RMM agent + monitoring | NinjaOne | `available: false`, Phase 5 |
| (network, not in the playbook) | Unifi | `available: false`, Phase 5 |
| (network, not in the playbook) | Meraki | `available: false`, Phase 5 |

### The big one: Microsoft

Seven of the nineteen rows are Microsoft, and **one connector answers
all of them**: Microsoft Graph.

| Playbook row | Tier |
|---|---|
| M365 Business Premium (prerequisite, licensing) | Complete |
| Device management (Intune) | Core |
| MFA | Core |
| Endpoint Protection P1 (Defender) | Core |
| Email Protection P1 (Defender for O365) | Core |
| Conditional Access (starter) | Core |
| Endpoint Protection P2 (Defender) | Compliance & Governance |

This is the largest single gap in the product and the highest value
one. It answers the whole MSP Core baseline, the licensing prerequisite
the playbook calls a gate, and the playbook's own completion criteria
("MFA enforced; break-glass documented", "Business Premium active for
all users").

It also has the hardest authentication story: per-client GDAP into
tenants we administer, not one API key. See `docs/USERS_AND_TEAMS.md`,
which already waits on a Microsoft 365 decision. **Both decisions are
the same decision**, and making it once unblocks both.

Migration 021 already seeded `intune`, `entra`, `defender-p1` and
`defender-o365` as systems, so the names exist; nothing reads them.

### Not built, not catalogued, not seeded

| Playbook row | Vendor | Note |
|---|---|---|
| M365 baseline management | Inforcer | `docs/INFORCER.md` exists, OpenAPI read 25/11. Named in `standardSignals.js`. Nearest to ready. |
| Application whitelisting | ThreatLocker | Nothing anywhere. |
| Privileged access, JIT elevation | ThreatLocker Elevation Control | Same connector as above. |
| Password manager | Keeper Enterprise | Nothing. See the credentials question in `BUILD_PHASES.md`. |
| Vulnerability scanning & EASM | ConnectSecure | Nothing in VersionFour. Lindentech holds API access. |
| Compliance Manager | Secure Connect | Nothing. Per framework, not per endpoint. |

### Named in the playbook body, not in Appendix A

- **Pax8 / Microsoft CSP.** Licence provisioning and the first-invoice
  variance check ("vendor billed vs contract vs RMM/Entra deployed").
  That check is a three-way reconciliation VersionFour is unusually
  well placed to do, and it needs Pax8, Halo and Graph at once.
- **Microsoft Partner Center.** Phase 2 of onboarding.
- **SharePoint.** Seeded as a system in 021. The client folder.
- **The backup platform.** The playbook says "configure backup
  monitoring", "confirm backups and run a test restore" and "backup
  platform access" and **never names a product**. Backups is the next
  topic Glyn named. This is the gap to settle first, because the
  playbook makes a test restore a completion criterion and nothing in
  VersionFour can see one.
- **IT Glue / Hudu.** The playbook says documentation lives there.
  VersionFour is what replaces them, so every "document in IT Glue /
  Hudu" line in the playbook is a line that becomes a VersionFour line.
  Worth a pass over the playbook once documentation is signed off.
- **Entra PIM**, optional, for clients needing JIT Microsoft admin.
- **Xero**, seeded as a system in 021, not in the playbook.
- **ECPPro**, seeded as a system in 021, not in the playbook and not
  mentioned since. Possibly dead; ask.

### The three lists disagree, and that is the finding

- Migration 021 seeded **12 systems**.
- The connector catalogue holds **6**, of which **3** are built.
- The playbook's stack has **19 rows**, plus about 8 more named in its
  body.
- Glyn's wish list adds **3**.

`docs/SYSTEMS_AND_INTEGRATIONS.md` already identified this drift on
25/11 and proposed `systems.connector_provider` to fix it. **That piece
of work comes before any new connector**, or the fourth list starts the
day Access4 is added.

---

## 4. Suggested order, for when documentation is signed off

Not a commitment. The reasoning matters more than the sequence.

1. **Close the systems/connectors drift.** `SYSTEMS_AND_INTEGRATIONS.md`
   as written. Cheap now, expensive per connector added.
2. **Decide what a documented field is**, and whether it is the asset
   field. No connector work until this is answered, because every
   connector after it inherits the answer.
3. **The Microsoft decision**, once, for Graph and for the user sync.
   Seven playbook rows and the whole Core baseline wait behind it.
4. **NinjaOne**, already catalogued, and the playbook's "RMM on 100% of
   devices" completion criterion.
5. **Backups**, once Glyn names the platform.
6. **Inforcer**, which has a read contract already.
7. **ConnectSecure**, **ThreatLocker**, **Keeper**, which complete the
   Compliance & Governance tier.
8. **Access4**, **Quotory**, **Otter**, once recommendations and the
   roadmap have a home.

---

## 5. Questions for Glyn

1. **Is EasyDMARC part of the stack?** It is built and the playbook
   does not list it.
2. **Which backup platform?** The playbook never names one, and a test
   restore is a completion criterion.
3. **Is ECPPro still a thing?** Seeded in 021, unmentioned since.
4. **Otter: which direction?** A link out costs nothing and works
   today. A connector is a phase.
5. **Does a derived field live in the document body or beside it?**
   This decides whether document reviews survive the first sync.
