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

### 08/12/2026: `/v1/domains/overview` does not answer, and never did

The run history says this call has returned **422 on every run since the
sync was built on 25/11/2026**. Not once succeeded. Every one of those
runs was recorded as `outcome: "ok"`, because three separate defects hid
it: `recordError` was an UPDATE alone so a client with no row yet got
nothing written, the audit outcome was hardcoded, and the log object was
never passed into the import. All three are fixed.

Ten request shapes were then tried against the live credential, one
deploy at a time, with the answer printed on the Settings test button:

| Shape | Answer |
|---|---|
| body, as the sync sent it | 422 |
| `organizationId` alone | 422 |
| full ISO timestamps | 422 |
| `organization_id`, snake case | 422 |
| organisation in the query string | 422 |
| in the query string and the body | 422 |
| query string, empty body | 422 |
| snake case throughout, with `start_date` / `end_date` | 422 |
| snake case and camel case without paging | 422 |
| epoch seconds | 422 |
| **`GET /v1/domains` for the same organisation** | **works** |

Every 422 carried the same body: the bare phrase `Unprocessable Entity`,
with no field named. Their spec marks nothing on this endpoint as
required and documents the 422 as "the organization with the provided
`organization_id` doesn't exist", which the organisation id disproves:
it reads as `org_...`, exactly their own example's format, and the same
id reads fine on `GET /v1/domains`.

So the credential is sound, the organisation is real and readable, and
the fault is that one endpoint. **The sync now reads `GET /v1/domains`.**

What that costs, and it is said on screen rather than papered over:

| Lost | Kept |
|---|---|
| `volume` | `policy`, with `missing` and `none` still apart |
| `spf_pass_rate`, `dkim_pass_rate` | `type`, sending vs parked |
| `dmarc_compliance` | `domainVerified` |
| the `spf` / `dkim` / `dmarc` record status | the domain group, now by **id as well as name** |

Those come back `null`, and null renders as not known. A zero would read
as "none of this client's mail is compliant", which is a different and
much worse claim than "EasyDMARC was not asked".

Two shape notes for whoever picks this up:

- `/v1/domains` answers in **camel case** (`domainGroup`, `domainVerified`)
  while `/v1/domains/overview` answered in **snake** (`domain_group`,
  `domain_verified`). `domainFrom` reads both.
- EasyDMARC's own examples disagree about whether `domainGroup` holds
  the group's name or its id, so rows are filed under every name they
  give and the sync looks up by id first.

**Open with EasyDMARC:** what does `POST /v1/domains/overview` want? It
is still on the client's allow list, so the day there is an answer this
is a small change and not a rewrite.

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

---

# Built 25/11/2026

Route A. Migration `035_domain_authentication_reading.sql`, one table,
and **no new join**: an EasyDMARC organisation is a client exactly as a
Huntress organisation is, so `client_links` carries it with
`source = 'easydmarc'`. That is the whole reason it was built as a
table rather than a column, one day earlier.

Route B, the batched DNS lookup, is **not built**. It is on the allow
list in the client so it can be, but it depends on the domain assets
holding real domain names and nobody has checked that. Building on
unverified data is the thing these two days have been about.

## Read only, enforced differently

`huntressClient.js` is safe because it exposes `get` and nothing else.
That does not work here, so `easydmarcClient.js` holds an explicit allow
list:

```
GET   /v1/partners/me
GET   /v1/organizations
GET   /v1/domains
POST  /v1/domains/overview
POST  /v1/dns-lookup/dmarc/batch
```

Exact strings, not a pattern, because a pattern is how
`/v1/domains/overview` quietly becomes `/v1/domains/{domain}` with a
DELETE next to it. Anything else throws before a request is built.

The redirect handling is manual, for the reason the probe found: Node's
`fetch` rewrites a 302 POST to a GET, so a redirected token request
would arrive empty and look like bad credentials. It follows one hop,
and only within `api2.easydmarc.com`, because a redirect carrying a
client secret off their host is not one to follow.

Both published response envelopes are read, `{ data, meta }` and
`{ items, total }`, since the spec and the guide disagree and only one
of them is right. `pageSize` is always sent, because the spec says it
defaults to 1.

## What the reading holds

`sending` and `parked` are counted apart, and the enforcement counts are
of sending domains only. A parked domain at `p=reject` is correct and
expected and says nothing about whether the client is protected when
they send.

`missing` and `none` are counted apart too. No record at all and a
record set to monitor are different problems for different people.

The compliance percentage is stored with `window_start` and
`window_end`, because the figure is over a date range and without the
range it is a number nobody can check. The screen prints both or
neither.

## A state the Huntress module does not have

`partial`. A Huntress product is on or off for an organisation. Domain
authentication is per domain, and three of a client's four sending
domains being at reject is neither protected nor unprotected. The cell
reads **partly**, with "3 of 4 sending domains at enforcement" under it,
and that row counts towards **entitled and not running** on a client who
pays for it.

## One source per feature, now enforced

The mapping screen is one table across both vendors, and a feature one
vendor already answers is not offered to the other. The write path
enforces it as well as the screen: mapping EasyDMARC onto a feature
Huntress answers clears the Huntress one, because two systems answering
one row would need a rule for when they disagree and "Huntress says
running, EasyDMARC says partly" has no honest resolution.

## The Domains section, 25/11/2026

The per domain detail was being stored and nothing was drawing it. It
is now on the client's Domains section, as a **join and not an import**.

The domain assets came from Halo and may have a technician's notes on
them. EasyDMARC knows the policy and how much mail is passing. Neither
overwrites the other, and `domainMatch.js` lines them up by name.

Three outputs, and the third is the one worth having:

| | |
|---|---|
| Matched | the asset's row gains a **DMARC** column (at reject, monitoring only, no DMARC record) and a **Mail passing** column (SPF and DKIM pass rates, compliance, messages seen) |
| Documented here, not in EasyDMARC | counted as **here but not in EasyDMARC**: either nobody added it there, or it is not theirs any more |
| In EasyDMARC, not documented here | listed underneath with an **Add as a domain** button |

Matching strips a scheme, a path, a port, a trailing dot and a leading
`www.`, so an asset somebody typed as `https://www.example.com/` finds
EasyDMARC's `example.com`. An asset whose name is not a domain name at
all, such as "Main website", says so rather than matching nothing
silently, because that is a thing to fix in the name.

Where two assets normalise onto one name, both say **cannot be
matched** and neither takes the reading. Attaching a DMARC policy to
the wrong one of a pair is worse than attaching it to neither.

The undocumented list is ordered sending first and weakest policy
first, so an undocumented sending domain with no DMARC record is the
top row.

### Add as a domain

The first write into `assets` that is not the Halo import.
`assetStore.createFromSource` takes a name, a client and a type, and
nothing else. The asset carries `source = 'easydmarc'` and no
`halo_id`, so the screen says "not from Halo" and the Halo import will
never think it owns it.

**The name is never taken from the request.** It is looked up in the
stored reading, so a client cannot post any string and have an asset
made from it, and the asset is named exactly what EasyDMARC calls it. A
domain that already matches an asset is refused rather than duplicated.

Creating a record here is audited as `asset.created`. An asset nobody
can account for is how a documentation platform starts being
distrusted.

### And a link from Security

"partly, 3 of 4 sending domains at enforcement" is a dead end without a
way to find out which one is not. The Security row now carries **See
the domains**, which opens the section that lists them.

---

# An organisation is not a client, 25/11/2026

The first build assumed EasyDMARC works like Huntress, where an
organisation is a client. **It does not, and the screen said so
immediately:** two organisations, both called Lindentech, nought
joined, sixty five clients not joined.

Lindentech's account holds every client's domains in a **domain group**
named after the client. BOURKES holds `bourkes.com.au`. CORE LITHIUM
holds `coreexploration.com.au`, which is also the clearest proof that
matching on domain names would not have worked either: nothing about
that domain says Core Lithium.

So the thing that belongs to a client is a domain group.

## What changed

`client_links` did not. A group is an external thing with an id and a
name that belongs to exactly one client, which is what that table
holds, so `source = 'easydmarc'` now carries a `dmngrp_…` instead of an
`org_…`. Migration 036 renames `domain_authentication.org_id` and
`org_name` to `external_id` and `external_name`, because a column
called `org_id` holding a group id is the kind of small lie that costs
somebody an hour in six months. Nothing had ever been written to it.

Each source now says what a client joins to, and the screens use the
word: **organisations** for Huntress, **domain groups** for EasyDMARC.
A row also names the organisation its group sits under, since two
organisations can hold a group of the same name.

## The sync got much cheaper

It was one call per client. It is now **one call per organisation**,
because every client's domains come back in the same read and are
split by `domain_group` afterwards. Two organisations means two calls
for the whole estate, against sixty five for the old shape.

That removes the 170 second budget and the oldest first ordering
entirely. Everybody is read every run.

Two things that fall out and are worth keeping:

**Domains filed under no group** are counted rather than lost. A domain
EasyDMARC watches that belongs to nobody is a real thing to go and fix.

**A group with no domains is a real answer**, not a failure. It records
an empty reading rather than an error, because the group existing and
being empty is a fact.

`domainFrom` now keeps `domain_group`. The first build dropped it,
which would have made the attribution impossible.

## What has not been driven

Everything above was driven in a browser against a seeded reading. **No
call has been made to EasyDMARC**, because API access has to be enabled
by their sales team first. So the credentials path, the token exchange,
the redirect handling and the real response shapes are written from the
published contract and tested against it, not against the live API.
