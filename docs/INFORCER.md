# Inforcer: the system, before the integration

Written 25/11/2026. **The API half of this is empty on purpose.**

`docs.inforcer.com/en/articles/12096007-rest-api-v1` returns 401 to
anybody not signed in, and Inforcer publish no OpenAPI document, no
developer site and no API host that answers from outside. Everything
on `portal.inforcer.com` returns the portal's own HTML, including the
paths a spec would live at.

So this is what can be known without the article: what the system is,
why it is one, and what the integration would have to answer. The two
days behind this document are a lesson in not designing against an API
nobody has read, and Inforcer is not getting an exception.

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

## The join, which may be free

Every other integration so far has needed name matching. Inforcer
works in **Microsoft 365 tenants**, and a tenant has a GUID.

Huntress already hands us one: `identity_provider_tenant_id` on an
organisation, which is in the coverage reading. So for any client
joined to Huntress with identities, we may already hold the tenant id
Inforcer keys on, and the two could be joined on a GUID rather than on
a name somebody typed twice.

Worth checking before building a fourth name matcher.

## The thing to be careful about

Inforcer **pushes policy into client tenants**. That is what it is
for. An API credential for it is not a read credential by nature: it
is a key to the configuration of every Microsoft 365 tenant
Lindentech manages.

`connector_credentials` is already described in CLAUDE.md as the crown
jewels. This one is the crown jewels of the crown jewels, and the
read-only rule is not a convention here:

- The client exposes only the reads, as an allow list of method and
  path pairs, the way `easydmarcClient.js` does rather than the way
  `huntressClient.js` does, because an allow list is explicit
- The key should be created with the least Inforcer will give us
- No write path, ever, without that being its own decision

## What is needed before any of this is built

From the article nobody but a customer can read:

1. **Base URL and auth.** Key, bearer, OAuth, and where the key is
   generated.
2. **Rate limits**, published or not.
3. **Does it list tenants**, and what identifies one: an Inforcer id,
   the Microsoft tenant GUID, or both.
4. **Does it expose baselines and drift per tenant**, or only the
   baselines themselves. A third party noted a `beta/baselines`
   endpoint for baseline information and assigned tenants, which is a
   hint and not a contract.
5. **Does it expose the assessment or framework scores**, which is the
   part that would reach Standards.
6. **What the write surface is**, so the allow list can be drawn
   around the reads.

Paste the article and this document gets its second half.
