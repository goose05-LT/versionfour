# What Huntress actually reports, before building the sync

Probed 25/11/2026, against the published API reference at
`https://api.huntress.io/docs` and the OpenAPI document behind it,
`https://api.huntress.io/v1/swagger_doc.json`. No Lindentech credentials
were used and no call was made against the account: this is the contract
Huntress publishes, read before anything is designed against it.

The question this was meant to answer is the one left open in
`CLIENT_PAGE.md`: the client Security section has an **in place** column
that says "not checked" on every row, and nothing can fill it until
somebody knows whether Huntress reports coverage per endpoint, per
organisation, or both.

**It reports both, and the per organisation answer is the cheap one.**

---

## The shape of the thing

Base URL `https://api.huntress.io/v1/`. Basic authentication: an API key
and secret, base64 encoded as `key:secret` into an `Authorization: Basic`
header. Keys are generated at `<subdomain>.huntress.io`.

**60 requests per minute**, on a sliding window, per API account. That is
the number that decides the design. It is not a budget for a request made
while somebody is looking at a screen.

Paging is `limit` and `page_token`, with a **maximum limit of 500**, and
a `pagination` object carrying `next_page_token`. List responses are
`{ "<resources>": [...], "pagination": {...} }`; single responses are
`{ "<resource>": {...} }`.

Huntress calls a customer an **organization**, inside an **account**.
Lindentech is the account; each client is an organization.

### This API can do damage, so ours will not let it

The published surface includes `DELETE /v1/accounts/{id}`,
`DELETE /v1/agents/{id}`, and `POST /v1/agents/{id}/isolation`, which
pulls a machine off the network. VersionFour documents infrastructure and
does not change it, so `huntressClient.js` exposes `get()` and nothing
else, and the connector never constructs a non-GET request.

`GET /v1/actor` returns the reseller, account and user behind a
credential, and **does not report what that credential is allowed to
do**. So there is no way to check from the API that a key is read only.
The guard has to be ours, and the key should still be created under a
Huntress role with read only permissions, belt and braces.

---

## Coverage per organisation, free

`GET /v1/organizations?limit=500` returns, for every organisation, with
no extra call:

| Field | What it is |
|---|---|
| `id` | Huntress id for the organisation |
| `name` | The public facing name |
| `key` | The subdomain |
| `agents_count` | Number of all agents |
| `sat_learner_count` | Number of SAT learners |
| `billable_identity_count` | Number of billable identities |
| `identity_provider_tenant_id` | The IdP tenant behind the identities |
| `logs_sources_count` | Billable SIEM log sources |
| `incident_reports_count` | Incident reports for the organisation |
| `updated_at` | Last change, ISO-8601 |

Every client, in one or two requests. That is the whole **in place**
column at a cost that fits comfortably inside a nightly sync and inside a
single HTTP request if it ever needed to be.

## What is actually working, one call per client

`GET /v1/organizations/{id}` returns the same object plus
`actual_usages`, described as "actual usage metrics for the
organization's **active products**, broken down by product type". The
published example:

```json
{
  "edr":  { "billable_agents_count": 42, "unresponsive_agents_count": 2,
            "outdated_agents_count": 1, "isolated_agents_count": 0 },
  "sat":  { "learners_count": 25 },
  "itdr": [ { "type": "microsoft", "identity_provider_tenant_id": "abcd-1234",
              "billable_identities_count": 100, "total_identities_count": 150 } ],
  "ispm": [ { "type": "microsoft", "identity_provider_tenant_id": "abcd-1234",
              "billable_identities_count": 100, "total_identities_count": 150 } ],
  "siem": { "billable_log_sources_count": 5, "retention": "90/7",
            "current_billing_cycle": { "online_gb": 12.34, ... } }
}
```

Two things matter here.

**Which keys are present is itself the answer.** `actual_usages` covers
the organisation's active products, so an organisation with no `sat` key
is not running SAT. That is a stated fact rather than a count of zero
inferred to mean something.

**`unresponsive_agents_count` and `outdated_agents_count` are the
difference between deployed and working.** 42 agents of which 2 have
stopped calling home is the row somebody needs at 2am, and the list
endpoint's plain `agents_count` cannot say it.

The cost is one request per organisation. At 60 a minute that is a
background job with a progress count, the same shape as the asset import,
not something done while a page is loading.

## Per endpoint, if it is ever wanted

`GET /v1/agents?organization_id=<id>&limit=500` gives one row per
machine, carrying `hostname`, `platform`, `os`, `serial_number`,
`last_callback_at`, and the fields that say whether protection is really
on: `edr_version` (**null when EDR is not installed**),
`defender_status`, `defender_policy_status`, `firewall_status`,
`tamper_protection_configured` against `tamper_protection_actual`.

That is a real per asset join and a genuinely useful one later, since
`serial_number` and `hostname` are what Halo assets carry too. It is not
needed for the Security section and should not be built into it.

`GET /v1/identities` is the same idea for people: `email`, `enabled`,
`mfa_enabled`, `risk_level`, `password_last_changed_at`,
`on_premises_sync_enabled`, and `enabled_products` listing the Huntress
products active on that identity's tenant.

---

## Glyn's six rows, answered honestly

| Row | Huntress | From |
|---|---|---|
| EDR | **Yes** | `actual_usages.edr`, plus unresponsive and outdated counts |
| SAT | **Yes** | `actual_usages.sat.learners_count`, or `sat_learner_count` on the list |
| ITDR | **Yes** | `actual_usages.itdr[]`, per identity provider tenant |
| Email Security | **No usable answer** | see below |
| Password manager | **Not Huntress** | different vendor entirely |
| EasyDMARC | **Not Huntress** | different vendor entirely |

And three worth taking because they arrive free with the rest: **ISPM**
(identity posture), **SIEM** log sources, and the EDR health numbers.

### The Email Security trap

Huntress sells Managed Email Security. It appears in this API as a trial
product (`GET /v1/trials?product=email_security`), as an incident
platform, and as an indicator type `email_security_detections`. It does
**not** appear in `actual_usages`, and there is no per organisation
count of protected mailboxes anywhere in the published surface.

So Huntress can tell you an organisation had an email security incident.
It cannot tell you whether an organisation has email security. Those are
not the same fact, and the Email Security row must not be filled from
incidents, because a client with the product and no incidents would then
render identically to a client without the product.

`GET /v1/trials` and the reseller subscription endpoints are both
**account level, not organisation level**, so neither rescues it. The
Email Security row stays "not checked" until there is a source that can
honestly answer it.

---

## The joining problem, which is the real work

Huntress organisations carry `name` and `key`. There is no field for
storing a VersionFour id in Huntress, and nothing in a Huntress
organisation points at a Halo client. So the join is by name, with a
person confirming it, exactly as the Halo client matching already works.

`src/domain/clientIntegrations.js` already has the four states this needs
and names them well:

```
mapped               connected, and this client has an id in it
connectedNotMapped   we hold credentials, this client is not joined
notConnected         the connector exists, nobody has set it up
notBuilt             nothing reads from it yet
```

It also says, in a comment, that Halo is the only connector that can
carry a client id today, "and inventing one here would put a column in
the browser that does not exist in the database". So something has to be
added, and there is a choice to make rather than a default to follow:

- **`clients.huntress_org_id`**, matching the existing `halo_id` column.
  Consistent with what is there. A column per vendor, forever.
- **A `client_links` table** of `(tenant_id, client_id, source,
  external_id, external_name, matched_by, confirmed_at)`. One shape for
  Huntress, Ninja, Unifi, Meraki and whatever follows, and it records
  *how* the match was made, which a column cannot.

The second is the right answer for a product with four more connectors
planned, and it is a bigger change than the Security section needs on its
own. That is a decision for Glyn, not for me.

---

## What this means for the sync

Written as a proposal on the morning of 25/11. Built the same afternoon,
and what follows the list is what it turned into.

1. **A nightly `huntress_org_coverage` row per client**, carrying the
   `actual_usages` breakdown, the organisation id and name it came from,
   and `last_fetched_at`. Header columns for what the Security section
   filters on, a JSONB body for the breakdown, in the house pattern.
2. **Absent is not empty, enforced in the table.** No row at all means
   nobody has synced this client. A row with no `edr` key means Huntress
   says this client is not running EDR. A row whose `last_fetched_at` is
   four days old says four days old on the screen. Three different
   sentences, never one.
3. **The in place column reads from that row, not from the plan.** A
   client entitled to EDR with 42 agents and 2 unresponsive reads as
   such. A client entitled to EDR with no Huntress organisation matched
   reads as "not joined to Huntress", which is a gap in our mapping and
   not an accusation about the client.
4. **Email Security, password management and EasyDMARC keep saying "not
   checked"** until each has a source. Three rows answered out of six is
   the honest outcome of this probe, and a screen that admits it is worth
   more than one that fills the gaps.

EasyDMARC has its own public API and is the obvious next probe. The
password manager depends on which one Lindentech standardised on, which
is not recorded anywhere in VersionFour yet.

---

# Built 25/11/2026

Migration `033_client_links_and_huntress.sql`, three tables.

## The join: `client_links`

Glyn picked the table over a column per vendor. One shape for Huntress,
Ninja, Unifi, Meraki and whatever follows:

```
client_links (tenant_id, client_id, source, external_id, external_name,
              matched_by, confirmed_by, confirmed_at, last_seen_at)
```

Two unique indexes, both qualified `WHERE deleted_at IS NULL`: one
organisation per client per source, and one client per organisation per
source. The second is the important one. **Two clients joined to one
Huntress organisation would put one client's security posture on another
client's page**, which is the worst single thing this product could do,
and an index is the only thing that actually stops it when two
administrators are on the matching screen at once.

`matched_by` is what a column could not record. A name matching is a
guess that looked safe; a person choosing is a decision. The screen says
which, on every joined row, until somebody confirms it.

**Halo is deliberately not moved in here.** `clients.halo_id` is load
bearing for the client import and its unique index, and moving it is a
change to the import rather than to the join. `clientIntegrations.js`
resolves both, so nothing above the store cares which holds the answer.

## The rules, in `domain/clientLinks.js`

Name matching normalises case, punctuation and `&`, and strips one
trailing company suffix from a short list. **Group, Holdings and
Services are not on that list**: they are how two different companies
tell themselves apart, and stripping them is how two clients collapse
into one match.

Ambiguity runs both ways, and the second direction is the one that bites.
"Acme" and "Acme Pty Ltd" are two Huntress organisations whose names both
land on one client. Each row on its own looks like a clean proposal, and
applied as a batch they would join one client to two organisations.
A client proposed by more than one organisation is therefore proposed by
none of them. That was a real bug, caught by a test written before the
screen existed.

A link whose organisation Huntress stops reporting is **surfaced, never
deleted**. A short list from a half failed call must not quietly unjoin
forty clients.

## The mapping: `feature_sources`

Huntress reports products: `edr`, `sat`, `itdr`, `ispm`, `siem`.
Lindentech sells features: Endpoint Protection, Security Awareness
Training and the rest. Joining those by name in code is the mistake
migration 032 was written to avoid one level up, so it is a stored
decision, same shape as `asset_field_sources`, set on Admin, Security.

No mapping means the Security section says nobody has checked. It does
not guess from a name.

## The reading: `huntress_coverage`

Header columns for what the screen filters on, a jsonb `usage` for the
breakdown. **Every count is nullable and none has a default**, which is
the whole reason the table looks the way it does: a `DEFAULT 0` would
turn "not synced" into "no agents" across every client at once.

The two halves age independently, because the two calls answer different
questions:

| | Written by | Says |
|---|---|---|
| `summary_fetched_at` | the list call | how many agents, learners, identities, log sources |
| `usage_fetched_at` | the per organisation call | which products are **active**, and how many agents stopped calling home |

`products` NULL means the detail call has not run. An empty array means
it ran and Huntress reported none. The screen draws those differently:
`pending` shows the count and says it does not yet know whether the
product is on, because **42 agents is not the same statement as "this
client runs EDR"**. An organisation with three agents left over from a
trial has agents and no product.

Unjoining a client also forgets its coverage row. A reading taken about
an organisation this client is no longer joined to must not keep
answering for them.

## The connector

`huntressClient.js` exposes `get` and `getAll`, and there is no code path
that could send anything else. The published Huntress API carries
`DELETE /v1/accounts/{id}` and `POST /v1/agents/{id}/isolation`, which
pulls a machine off the network, so read only here is enforced by the
client rather than by intent.

The 60 a minute limit is a sliding window held per client instance, with
two requests of headroom because our window and theirs do not start at
the same instant.

The sync is an entry in `sync/imports.js`, so it gets the schedule, the
run history and the Import screen for free. The detail pass goes **oldest
first until a 170 second budget is gone** and reports how many are left;
the next run continues where it stopped. App Service gives a request 230
seconds, and past about 150 joined clients one pass does not fit.

## The six rows, as built

Three answered, three not, and the screen says which:

| Row | Reads |
|---|---|
| EDR | running / not running, agent count, how many stopped calling home |
| SAT | running / not running, learner count |
| ITDR | running / not running, identity count |
| Email Security | nobody has checked |
| Password manager | nobody has checked |
| EasyDMARC | nobody has checked |

The counts above the table gained three: **running per Huntress**,
**entitled and not running**, and **not calling home**. The middle one is
the row that matters at 2am and in a QBR, and it did not exist before
there was something to compare the plan against.

## The machines, 25/11/2026

The coverage row says a client runs EDR and how many agents Huntress
bills them for. It cannot say **which machine has no agent on it**,
which is the question somebody actually has.

`GET /v1/agents` takes `organization_id` as an **optional** filter, so
one paged sweep at 500 a page covers every machine in the account and
is split by organisation afterwards. A handful of calls for the whole
estate rather than one per client. Stored on `huntress_coverage` as
`agents` jsonb with its own `agents_fetched_at`, because the agent
list and the product usage are two reads with two ages: a client can
have last night's machines and last week's usage.

### What a machine says about itself

`edr_version` is **null when EDR is not installed**, so an agent can
be present on a machine EDR does not protect. That is the field the
whole thing turns on. Beside it: `last_callback_at`,
`defender_status`, `firewall_status`, and tamper protection
**configured against actually reported**, which is a real gap worth
drawing when the two differ.

### Quiet is our word, not theirs

A machine that has not called home in **seven days or more** is drawn
as quiet, and the screen states the threshold. Huntress has its own
`unresponsive_agents_count` in `actual_usages`, and the two are kept
apart rather than reconciled: theirs is a rollup under their
definition, ours is per machine under a stated one. Neither is
corrected to match the other.

**Never heard from is not quiet.** An agent with no
`last_callback_at` reads as "not reported", because nobody saying is
not a finding about the machine.

### Matched on hostname, and only on hostname

Huntress reports a serial number and our assets have no serial column
to match it against: it would be in a mapped field if anybody had
mapped one, which is not something to rely on. So it is hostname,
case insensitive, domain suffix stripped, and the screen says so.

Two assets sharing a hostname, or two agents sharing one, attach to
neither. On QSM Fabrication that is ten assets, being five pairs of
exact duplicate names, each one active record and one inactive. The
screen lists them, because two records for one machine is worth
finding on its own.

### Only the types that could have an agent

Server, virtualisation host, virtual machine, workstation and laptop.
A printer with no agent is not a finding and is not counted as one.

The "no agent" list puts active machines first and says how many are
inactive or archived, where having no agent is what you would expect.
