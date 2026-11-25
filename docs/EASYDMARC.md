# What EasyDMARC actually reports, before building anything

Probed 25/11/2026, against the developer portal at
`https://developers.easydmarc.com` and the OpenAPI document behind it,
`https://raw.githubusercontent.com/easydmarc/public-api-docs/main/specs/easydmarc-openapi.json`
(OpenAPI 3.0.0, version 1.0.0). No Lindentech credentials were used and
no call was made against the account.

The question was the one `HUNTRESS.md` left: the client Security section
has an EasyDMARC row that says nobody has checked, and something has to
be able to answer it.

**Two things can, and they answer different questions.** That is the
finding, and it is worth more than either of them.

---

## Before anything else: access

API access is not self service. The support article says that if the
Public API page in the Admin Console is not available to the account,
"you will be redirected to a page which will instruct you to contact
sales", and that EasyDMARC sales then enable it per account.

So nothing here can be built and driven until Lindentech has asked
EasyDMARC to turn the API on. No plan tier is named on that page, and no
fee.

---

## The shape of the thing

Base URL `https://api2.easydmarc.com`. **Not** `api.easydmarc.com/v1.0`,
which is what EasyDMARC's own marketing page says. The OpenAPI document
and the getting started guide agree on `api2`; the marketing page is
wrong.

OAuth2 client credentials. `POST /auth/token` returns a bearer token
that **lasts 300 seconds, and `refresh_expires_in` is documented as
"Always 0 - token refresh is not supported"**. A sync that runs longer
than five minutes re-authenticates partway through, which Huntress
(plain basic auth) never has to do.

**60 requests per minute per customer**, the same number as Huntress,
plus unpublished daily limits. 429 carries `Retry-After`, and the guide
asks for jittered exponential backoff.

Paging is `page` (1 based) and `pageSize`, default 20 and maximum 100 on
the shared parameter.

### Three places the published documents contradict each other

Named because each one is a bug waiting to be written, and because this
is the second probe in two days to find that a vendor's guide and its
spec disagree.

| | OpenAPI says | The guide says |
|---|---|---|
| `POST /auth/token` body | `application/json` | `application/x-www-form-urlencoded`, with a `grant_type` field the spec does not mention at all |
| List envelope | `{ data, meta }` | `{ items, page, pageSize, total }` |
| `pageSize` on `/v1/domains/overview` | default **1** | default 20 |

A reader of the spec alone would send JSON to the token endpoint, read
`data` from a response that carries `items`, and pull one domain per
page. The code has to tolerate both envelopes and always pass
`pageSize` explicitly.

### The redirect trap, which bites Node specifically

The guide says some clients turn a `302 Found` into a GET when following
it, and tells curl users to pass `-L --post302`.

**Node's built in `fetch` is one of those clients.** WHATWG fetch turns a
302 on a POST into a GET, so a token request that gets redirected would
silently arrive as an empty GET and fail as a credentials problem. The
fix is `redirect: 'manual'` on the token call and re-POSTing to
`Location` ourselves.

### This API can do a great deal of damage

`DELETE /v1/domains/{domain}`, `DELETE /v1/organizations/{id}`,
`POST /v1/partners/subscriptions/{id}/cancel`,
`POST /v1/partners/payment-sources`, and the one that stands out:

```
POST /auth/magic-link
  Generates a short-lived, one-time URL that authenticates a specific
  user into a specific organization
```

A read only connector that leaked that endpoint would be a generator of
working logins into clients' EasyDMARC tenancies.

**And the Huntress guard does not work here.** `huntressClient.js` is
read only because it exposes `get` and nothing else. EasyDMARC uses POST
for reads: `/v1/domains/overview`, every `/batch` lookup and all of
`/v1/dmarc/rua/*` are POSTs that change nothing. So the guard has to be
an allow list of method and path pairs, written out, rather than a rule
about the verb.

---

## Route A: organisations, the way Huntress works

In the partner model an EasyDMARC **organization** is a client.
`GET /v1/organizations` pages through them, returning
`{ id: "org_...", name, createdAt, updatedAt, ownerUserId }`. Nothing in
an organisation points at a Halo client, so it joins by name with a
person confirming, and `client_links` already holds that shape with
`source` set to `easydmarc`. That is the table built for Huntress
earning its keep a day later.

`POST /v1/domains/overview` with `organizationId` then returns, per
domain:

| Field | What it says |
|---|---|
| `policy` | `none` / `missing` / `quarantine` / `reject` |
| `type` | `sending` or `parked` |
| `dmarc`, `spf`, `dkim`, `bimi` | `no-record` / `warning` / `valid` |
| `spf_pass_rate`, `dkim_pass_rate` | how much real mail is passing |
| `dmarc_compliance` | `{ compliant, none_compliant, overall_compliance }` |
| `volume` | messages seen in the window |
| `domain_verified` | whether EasyDMARC has proved ownership |

Two things in that list matter more than the rest.

**`missing` and `none` are different facts and the enum keeps them
apart.** `missing` is no DMARC record at all. `none` is a record that
exists and is set to monitor. A screen that drew both as "not protected"
would lose the distinction between nobody having started and somebody
having started and stopped.

**`sending` and `parked` are different too.** A parked domain at
`p=reject` is correct and expected. A sending domain at `p=none` is
monitoring, not enforcement. Rolling them into one percentage would make
a client look protected for owning dormant domains.

The compliance figures are over `startDate` to `endDate`, so a
percentage stored without its window is a number nobody can check.

Cost: one request per client, the same shape as Huntress, so the same
oldest first budget applies.

## Route B: look the domains up directly, no organisation needed

```
POST /v1/dns-lookup/dmarc/batch   { domains: [...], inheritRootDmarc }
```

No `organizationId`. It resolves and validates the published DMARC
record for **any** domain, returning the raw record, a parsed object,
and `validation` messages by severity.

VersionFour already holds domains: the client page's Domains section is
a filtered view of assets of type `domain` and `website`. So this could
answer "is this client's domain published at reject" for every client at
once, in a handful of requests, **including clients who are not in
EasyDMARC at all**.

Two honest caveats.

It says nothing about whether mail is actually passing. A domain
published at `p=reject` while 40% of the client's legitimate mail fails
alignment is worse than `p=none`, and only the RUA data in Route A
knows that. The published record is a statement of intent; the
compliance rate is a statement of fact.

And it depends on those asset names being real domain names. **That has
not been checked.** They come from Halo, and what Halo holds in a field
is the thing the last two days have been about.

## They are not alternatives

Route B is a cheap baseline that covers everybody and says whether the
record is there and enforcing. Route A is the real answer for the
clients Lindentech manages in EasyDMARC and says whether it is working.

Rendering them as one column would be the mistake. "No DMARC record
published" and "published at reject with a quarter of the mail failing"
are both bad and they are bad in different ways, needing different work
on a different day.

---

## The problem nobody has solved yet: which feature does this answer?

The Security group holds seventeen plan features. Going through them,
**not one of them is what EasyDMARC reports.**

The closest is Email Security, and mapping it there would be wrong.
Email Security in the Halo agreements means inbound protection, Defender
for Office 365 and the like, and Huntress sells a product by that name
too. EasyDMARC is outbound domain authentication. They are different
services bought from different vendors to stop different attacks, and
one feature answering both would be the name matching mistake again,
one level up.

**Glyn chose to add a feature, 25/11/2026.** Migration 034 adds
**Domain Authentication (DMARC)** to whichever group is mapped to the
security technology domain, at position 35, which puts it directly after
Email Security so the two rows about email sit together.

The key is spelled out, `domain-authentication`, rather than carrying
the random four character suffix every imported feature has. That suffix
is right for a name somebody typed into a contract and wrong for a row
code will want to find again.

**It says nothing about who gets it.** Which plans include domain
authentication is a commercial decision, so the migration adds no plan
values. Every client's Security section gains one more undecided row
until somebody says, which is the honest state rather than a gap.

The per domain detail still belongs on the Domains section eventually.
A feature is what a client is entitled to; whether a particular domain
is published at reject is a fact about that domain, and the two want
different screens.

### One thing the new row caught

The unmapped sentence used to read "Nobody has said which Huntress
product answers this." True for fifteen of the rows, and wrong for the
one that is EasyDMARC's, and for Password Management, which is somebody
else's again. It now names no vendor, and a test holds it that way.

## What building it would take

Noted so the size is known, not as a plan.

- `easydmarcClient.js`: token caching with a 300 second life, manual
  redirect handling on the token call, 429 and `Retry-After`, and an
  explicit allow list of the method and path pairs that read.
- `easydmarcConnector.js`: `testConnection` on `GET /v1/partners/me`,
  which names the partner and says whether it is RESELLER or STANDARD,
  plus `listOrganisations` and `readDomains`.
- A catalogue row, a secret key entry for the client secret, a registry
  line, and `source: 'easydmarc'` in `client_links`. No new join table.
- A `domain_authentication` reading per client, in the same two tier
  shape as `huntress_coverage`, because the same two tiers exist.
- `setFeatureSource` currently validates against the Huntress product
  list, so a second source needs a catalogue per source rather than one
  hard coded list.
