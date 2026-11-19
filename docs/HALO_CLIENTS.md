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
| `customertype` | int | Present on every record, `0` on everything sampled. Do not rely on it until a non-zero turns up |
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

### Proposed default import filter

**This is a proposal, not a decision. Glyn confirms it before it ships.**

Import:

- **482 Managed Services - Corporate Clients**
- **722 Managed Services - Enterprise Clients**

These are the clients whose infrastructure Lindentech actually runs, which
is the entire subject of the documentation.

Probably import, worth asking:

- **152 Voice Channel Partners** and **153 Adhoc Clients**. There is real
  infrastructure here, but whether Lindentech documents it is a business
  question
- **156 Internal Use Only**, because Lindentech itself needs documenting and
  lives somewhere in here

Do not import:

- **1 Prospects**, not clients yet, nothing to document
- **157 Ex-Clients**, offboarded
- **158 Invoicing Only**, a billing shell with no infrastructure behind it
- **160 Personal Customers**, home users
- **154 Website Client**, a website and nothing else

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

## A note on the Halo MCP tools

The MCP connector in the chat session returns a **curated view** of a client:
custom fields like Autopilot Setup and PartnerSecure Tier, not the raw
record. Useful for answering questions, wrong for building against.

VersionFour calls the REST API directly. Use `halo_get` with a path when
probing so what you see is what the app will get.
