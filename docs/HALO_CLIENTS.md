# Halo clients: the real shape

Probed against the live Lindentech Halo tenant on 19 November 2026. Every
field name and every top level below was read from the API, not assumed. If
something here stops matching, re-probe rather than guessing.

Endpoint: `GET /Client`. Halo's own docs are thin on this one, so this file
is the reference.

---

## The number that drives the whole design

**There are 1,501 clients in Halo**, counting inactive ones.

Lindentech does not document 1,501 clients. It documents somewhere under a
hundred. So the import filter is not a nice-to-have setting, it is the
feature: without it VersionFour opens on fifteen hundred rows and is useless
on the first morning, exactly like the ITGlue instance it replaces.

---

## Paging

- `GET /Client` returns `record_count` equal to the **page size**, not the
  total. That is a trap.
- Pass `paginate=true`, `page_size` and `page_no` and `record_count` becomes
  the **true total**. Use this form always.
- Inactive clients are **excluded by default**. Pass `includeinactive=true`
  to see them, which the import must, because a client going inactive is an
  event VersionFour needs to notice rather than a row that should silently
  disappear.

---

## Fields that matter

| Field | Type | What it is |
|---|---|---|
| `id` | int | The spine. Store it, never re-derive it from the name |
| `name` | string | Display name. Not unique, not clean, often has leading spaces |
| `toplevel_id` | int | The grouping. **The primary import filter** |
| `toplevel_name` | string | Denormalised label for the above |
| `inactive` | bool | The status filter. See the trap below |
| `customer_relationship` | array | `[{id, name}]`, for example `Customer`. The closest thing to a client type |
| `customertype` | int | **25 distinct values** across the 1,501, checked 19/11/2026. Named by lookup table 33. An earlier sample saw only `0` and this file said not to rely on it; that was wrong |
| `is_account` | bool | An accounts-only shell rather than a real client |
| `is_vip` | bool | Worth surfacing, not worth filtering on |
| `stopped` | int | Service stopped. Distinct from `inactive`, and worth watching |
| `itglue_id` | string | **The migration bridge.** Populated on clients that came from ITGlue |
| `xeroid`, `xero_tenant_id` | string | Already linked to Xero |
| `accountsid` | string | Accounting reference, for example `E-87328` |
| `sentinel_subscription_id`, `sentinel_workspace_name`, `sentinel_resource_group_name` | string | Already linked to Sentinel |
| `colour` | string | Hex, set per client in Halo |
| `logo` | string | Halo attachment URL, present on some |

### `itglue_id` is worth more than it looks

Some clients already carry their ITGlue id. When documentation gets migrated
out of ITGlue, that field is the join. It means the migration does not need
name matching, which is the thing that goes wrong quietly. Capture it on
import even though nothing reads it yet.

### Halo is already an identity hub

`xeroid`, `itglue_id`, `sentinel_*`, `accountsid` and `cautomateid` all live
on the Halo client record. That is a strong signal for the design: the Halo
client id is the spine, and every other system hangs off it. VersionFour
adds Ninja, Unifi and Meraki to the same pattern rather than inventing a
separate identity of its own.

---

## The ten top levels

Read live from `GET /TopLevel`:

| id | Name |
|---|---|
| 482 | Managed Services - Corporate Clients |
| 722 | Managed Services - Enterprise Clients |
| 152 | Voice Channel Partners |
| 153 | Adhoc Clients |
| 156 | Internal Use Only |
| 158 | Invoicing Only |
| 160 | Personal Customers |
| 154 | Website Client |
| 1 | Prospects |
| 157 | Ex-Clients |

### The default import filter

**Confirmed by Glyn on 19/11/2026 against a live preview**, not assumed.
The filter is editable on the Import screen; this is only the default.

Import, 69 clients:

- **482 Managed Services - Corporate Clients**, 63 clients
- **722 Managed Services - Enterprise Clients**, 6 clients

These are the clients whose infrastructure Lindentech actually runs, which
is the entire subject of the documentation.

**156 Internal Use Only was tried and dropped.** It holds 11 clients and
only about three are real. The other eight are `do not use`, three test
companies, `1 All Clients`, a `DEV CLIENT - INVOICING` shell and an
individual's email address as a client. Lindentech's own record is in there,
which is the only argument for it, and it is not worth eight rows every
technician has to learn to ignore. Turn it on in the filter if that changes.

Left out, and why:

- **1 Prospects**, 928 of them, not clients yet and nothing to document
- **152 Voice Channel Partners**, 185, real infrastructure but a business
  question
- **153 Adhoc Clients**, 140, same question
- **157 Ex-Clients**, 61, offboarded
- **154 Website Client**, 52, a website and nothing else
- **158 Invoicing Only**, 29, a billing shell
- **160 Personal Customers**, 17, home users
- **-1 and 0**, 9 between them, clients with no real top level set

### What the first live preview found

- **All 69 carry an `itglue_id`**, and 68 carry a `xeroid`. The ITGlue
  migration join is fully populated, so phase 7 is an id match rather than a
  name match. That is worth a great deal
- 15 are flagged VIP
- None of the 69 are inactive in Halo today, so the inactive path has not
  yet been exercised against real data

---

## The trap: `inactive` is not enough

Client id `1` is named **"do not use"**, sits in *Internal Use Only*, and
`inactive` is **false**.

So filtering on status alone imports it. The top level filter is what
actually does the work, and status is the second gate rather than the first.
Any import that relies on `inactive` by itself will pull in junk and look
like it worked.

---

## Lifecycle

What Glyn asked for, written down so the rule is explicit:

- A client marked **inactive in Halo** becomes **inactive in VersionFour**.
  It does not disappear. Offboarding takes months and the documentation is
  needed throughout it, most of all at the end
- An inactive client can then be **archived**, which is a person's decision
  and not something a sync does
- **Delete is a separate, later, explicitly confirmed action**, available
  only once the client is fully offboarded

The ordering matters. A sync may move a client to inactive. **A sync must
never archive and must never delete.** Those are human decisions about a
business relationship, and a product that lets a nightly job make them will
eventually destroy documentation somebody still needed.

---

## Halo's lookup tables

There is no `GET /CustomerType` and no `GET /CustomerRelationship`: both 404.
Halo keeps its dropdown values in numbered lookup tables, read through
`GET /Lookup?lookupid=N`, which the read-only application can see.

Found 19/11/2026 by scanning ids 1 to 40 for the table whose ids matched the
values sitting on the client records:

| lookupid | What |
|---|---|
| 33 | Customer Type |
| 89 | Customer Relationships |
| 11 | The index of every other lookup table, which is how the rest were found |

Customer type values, live:

| id | Name | Clients in 482/722 |
|---|---|---|
| 34 | Managed Services - Premium | 36 |
| 33 | Managed Services - Standard | 25 |
| 35 | Managed Client - Essential Support | 4 |
| 30 | Services Only Client | 2 |
| 31 | Adhoc Client - No Agreement | 0 |
| 17 | Not-a-fit | 0 |
| 37 | Partner MSP | 0 |
| 38 | No Active Services | 0 |

### Which fields are worth filtering on

Tallied across all 1,501 on 19/11/2026. A filter on a field that never
varies is a control that does nothing.

| Field | Distinct values | Verdict |
|---|---|---|
| `toplevel_id` | 12 | The primary gate |
| `customertype` | 25 | Filterable, named by lookup 33 |
| `customer_relationship` | 7 combinations | Filterable, named by lookup 89 |
| `inactive` | 2, and 1,000 of 1,501 are inactive | Its own switch |
| `stopped` | 2, 43 clients stopped | Its own switch, not the same as inactive |
| `is_vip` | 2, 18 clients | Worth showing, not worth filtering on |
| `is_account` | **1. False on every single client** | Rule kept, currently excludes nothing |

---

## The API application VersionFour uses

Created by Glyn on 19/11/2026: Client ID and Secret, agent login, **read
only** on Clients, Sites, Users, Assets and Knowledge base.

**`GET /TopLevel` is not covered by those permissions** and Halo answers
**500** rather than 403 when it is missing, which reads like an outage
rather than a permission. The connector does not need it: every client
record carries its own `toplevel_id` and `toplevel_name`, so the top level
list is derived from the clients. That is better anyway, because the derived
list carries a client count per top level, which is what actually helps
somebody tune the filter. The screen says when the list was derived, because
a derived list only contains top levels that have at least one client.

---

## A note on the Halo MCP tools

The MCP connector in the chat session returns a **curated view** of a client:
custom fields like Autopilot Setup and PartnerSecure Tier, not the raw
record. Useful for answering questions, wrong for building against.

VersionFour calls the REST API directly. Use `halo_get` with a path when
probing so what you see is what the app will get.
