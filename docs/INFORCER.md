# Inforcer

Written 25/11/2026, in two passes. The help article is behind a login
and returns 401, so the first pass was the system alone. Glyn pasted
the article, which says the one thing that mattered:

> The OpenAPI document is available at `/v1/openapi.json` without a
> token.

So the second half is read from the contract rather than from a
description of it. `https://api-anz.inforcer.com/v1/openapi.json`,
OpenAPI 3.0.4, 21 paths and 22 operations, fetched 25/11/2026.

---

## What it is

A multi-tenant Microsoft 365 management platform for MSPs, with a
second product for threat detection. Their own first line calls it
"built for MSPs combining Microsoft 365 management and agentic threat
detection" ([inforcer.com](https://www.inforcer.com/)).

Two products:

- **365 Manager**, which standardises policy across many tenants
- **inforcer TDR**, threat detection and response across Microsoft 365

What it works in, in its own nouns: **tenants**, **policies**,
**baselines** including shared ones, **drift**, **policy backups**,
**tenant assessments**, alignment and security scores, tags, and
framework mappings (CIS, NIST, Essential 8, ISO, HIPAA and others).

It covers Intune, Defender for Business, Defender for Office 365,
Entra ID including Conditional Access, Purview, Teams, Exchange,
SharePoint, OneDrive and Copilot. No non-Microsoft product is named as
something it manages.

It already integrates with PSAs, Halo among them, and can raise a
ticket when a tenant drifts.

## Why it is a system before it is an integration

`docs/SYSTEMS_AND_INTEGRATIONS.md` says a system and an integration
are one thing listed twice. Inforcer is the clearest example yet:
Lindentech uses it whether or not VersionFour ever reads from it.

As a system row:

| | |
|---|---|
| key | `inforcer` |
| name | Inforcer |
| vendor | Inforcer |
| purpose | Microsoft 365 baseline management and drift across tenants |
| url | https://portal.inforcer.com |

It is not in migration 021's seeded twelve, so it goes in the same way
EasyDMARC will: added as a system, and linked to the connector when
one exists.

## What it would answer that nothing else does

VersionFour already asks two questions Inforcer is the natural source
for, and today nothing answers either.

**The Security section.** Two plan features in the Security group have
no source: *Microsoft 365 Security Management* and *Security
Compliance Management*. Inforcer's tenant alignment is what those mean
in practice.

**Standards.** This is the bigger one. VersionFour has standards and
assessments, and Glyn wants the assessment to become three buttons
with the evidence behind it. Inforcer already maps tenants against
CIS, Essential 8 and the rest. A standard whose answer can be read
from the system that enforces it does not need a person to click
anything, and that is the most interesting thing on this page.

It is also the thing most likely to be wrong if designed from a
marketing page, so it waits.

## The shape of the thing

Regional hosts. Lindentech is on **`https://api-anz.inforcer.com`**,
and there are `-eu`, `-uk` and `-us` besides. The region is part of
the credential's world, not a parameter, so it belongs in the
connector config.

OAuth2 client credentials: `POST /oauth/token`, form encoded,
`grant_type=client_credentials`. **Tokens last 60 minutes**, which is
twelve times EasyDMARC's five and means a sync will almost never see
one expire mid-run. It is still fetched on demand with a skew.

**400 calls a minute per partner**, against Huntress's and
EasyDMARC's 60. There is no budget to spend here. 429 carries
`Retry-After`.

Errors are `application/problem+json`: `{ type, title, status }`.
401 is a missing or expired token, 403 is a missing permission **or a
tenant outside the API client's scope**, which is a distinction worth
keeping: a 403 may mean the credential is fine and the client is not
in its filter.

### The credential expires

Every other connector here is set once. An Inforcer API client has an
**expiry date between 14 and 180 days** from when it is set, and the
secret is hashed and cannot be shown again.

So this is the first connector where "it worked yesterday" is not an
argument, and the app should say when the credential is due rather
than letting a 3am sync be the thing that finds out.

## The join is free

Tenants are keyed on **`msTenantId`**, the Microsoft tenant GUID, and
not on an Inforcer id. The first pass of this document guessed that
and it is right.

Huntress hands us the same GUID: `identity_provider_tenant_id` on an
organisation, already in the coverage reading. So a client joined to
Huntress with identities can be joined to Inforcer **on a GUID**, with
no name matching, no proposal and nothing for a person to confirm.

That is worth building first and falling back to name matching for
the rest, rather than writing a fourth name matcher.

## One call does nearly everything

`GET /v1/tenants` takes **no parameters at all** and returns every
tenant in the API client's scope, each carrying:

| Field | |
|---|---|
| `msTenantId`, `name`, `dnsName` | who it is |
| `secureScore` | Microsoft Secure Score, **null when not scored** |
| `alignmentSummaries[]` | per baseline: score, and the thresholds |
| `policyDiff` | a summary of the tenant's drift |
| `recentChanges` | policy changes detected recently |
| `lastBackupTimestamp` | when its policies were last backed up |
| `licenses[]`, `tags[]`, `isBaseline` | |

One request for every client. The same shape Huntress's organisation
list turned out to have, and the opposite of the per client fan out
the first EasyDMARC build assumed.

### The thresholds are theirs, not ours

`alignmentScore` is 0 to 100, and every baseline carries
`alignedThreshold` and `semiAlignedThreshold`: the scores at or above
which Inforcer calls a tenant aligned and semi-aligned.

**So nothing here invents a line.** Huntress's "quiet after seven
days" is our number and the screen has to say so. Aligned, semi
aligned and not aligned are Inforcer's, read from the same payload as
the score, and a tenant on 82 against a threshold of 85 is not
aligned because they say so.

`GET /v1/tenants/{msTenantId}/alignmentDetails` goes further, with
`alignmentMetrics`: policies matched, **matched because of an accepted
deviation**, deviated, missing from the tenant, and additional in the
tenant. The accepted deviation count is the interesting one: it is
Inforcer's version of `client_inclusions`, a documented exception
rather than a failure.

## Read only, and where the line falls

Nineteen of the twenty two operations are GETs. Of the three POSTs,
one is a read in disguise and two are not:

| | |
|---|---|
| `POST /v1/auditEvents/search` | a read. Search with a body |
| `POST /v1/reports/runs` | **starts a report run** |
| `POST /v1/tenants/{id}/assessments/{id}/runs` | **starts an assessment** |

So the allow list is every GET plus that one POST, written out the
way `easydmarcClient.js` does it. Neither run starter goes on it.

This matters more here than anywhere. Inforcer pushes policy into
client tenants: that is the product. The v1 API does not expose a
write of that kind, which is a relief rather than a reason to relax,
because the credential is still scoped by what the creating user
holds. Create it with the least Inforcer will give.

## The Standards finding, which is the real prize

`GET /v1/assessments` lists the assessments. Reading a client's
**result** is `POST .../assessments/{id}/runs`, which "runs an
assessment against a tenant and returns the result of each of its
checks", synchronously. There is no GET of a past run.

**So an assessment result is an action, not a read.** That is the
constraint the Standards work has to design around: VersionFour
cannot quietly refresh a client's CIS position on a schedule the way
it refreshes agents or domains, because asking is doing.

What comes back, per check, is close to exactly what
`KNOWLEDGE_BRIEF.md` asks for:

| Field | Why it matters |
|---|---|
| `key` | machine readable, such as `ensure_mfa_enabled_for_all_users` |
| `name`, `description`, `rationale` | the why |
| `importance` | severity |
| `impact` | what applying the fix costs operationally |
| **`remediation`** | **how to fix a failing result, in markdown** |
| `frameworks[]` | which CIS, NIST or Essential 8 control references it |
| `findings` | what it actually found |

Glyn asked for *"recommendations and remediation pre-defined and ready
to map to an existing initiative that can be reused"*. Inforcer
already has them, written, per check, mapped to frameworks, with a
severity and a stated operational impact.

The run summary gives `total`, `assessed`, `passed`, `failed`,
`notRun` and a score, with `notRun` meaning insufficient permissions
or an error rather than a pass.

That changes the Standards design and should be read before it is
started.

## The legacy API, and why not to use it

A `/beta` API still exists, keyed by an `Inf-Api-Key` header on a
`/api` base path, with 400 calls an **hour** rather than a minute. It
is documented as supported and due to be retired, keys do not work on
v1, and v1 tokens do not work on it.

Nothing here should touch it.

## What is left to decide

1. **Region** goes in the connector config, or is read from the
   credential. It cannot be guessed.
2. **Expiry** needs surfacing: a field on the connector, a warning
   before it lapses, or both.
3. **Which plan features** the alignment answers. *Microsoft 365
   Security Management* is the obvious one and *Security Compliance
   Management* may be another, but that is a mapping decision and
   belongs on the Mapping tab rather than in code.
4. **Whether assessments are run at all**, given each read is an
   action. Probably on a person pressing something, never on a
   schedule, and that is Glyn's call.
