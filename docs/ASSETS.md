# Assets, and the asset type map

Probed against the live Lindentech Halo tenant on 19 November 2026. Every
number and every type name below was read from the API, not assumed.

---

## The problem, in Lindentech's own data

**11,717 assets in Halo. 5,326 of them active.** So more than half are
already dead weight, before any filtering by client.

**59 asset types**, and this is the part that matters:

| Halo calls it | And also | And also |
|---|---|---|
| `NMS_ROUTER` | `Router` | |
| `NMS_SWITCH` | `Switch` | |
| `NMS_PRINTER` | `Printer` | `Print Server` |
| `NMS_WAP` | `Access Point` | `Wireless Network` |
| `NMS_SERVER` | `WINDOWS_SERVER` | `LINUX_SERVER` |
| `WINDOWS_WORKSTATION` | `Workstations` | `Workstation Setup` |
| `MAC` | `Macbook` | |
| `HYPERV_VMM_GUEST` | `VMWARE_VM_GUEST` | |
| `HYPERV_VMM_HOST` | `VMWARE_VM_HOST` | |

Three naming conventions in one list: `SHOUTY_SNAKE`, `Title Case`, and
`NMS_` prefixed. Nobody designed that; it accreted. A documentation platform
that shows it back unchanged inherits somebody else's filing mistakes and
makes them permanent.

**And fifteen of the fifty-nine are not devices at all.** `Backup
Information`, `Network Information`, `Voice Information`, `New User Setup`,
`Disable User Process`, `Application Deployment`, `Domain`, `Website`,
`Internet/ISP`, `VPN - Client VPN`, `VPN - Site-to-Site`, `SaaS Product`,
`Client Application`, `Sim Cards`, `Vehicle`. Those are Halo's information
assets: documentation records wearing an asset costume. Treating a backup
runbook as a device is how a device count becomes meaningless.

---

## The shape of the answer

**VersionFour owns its own asset types. Every connector maps into them.**

```
  Halo        NMS_ROUTER  ─┐
  Halo        Router      ─┼──►  VersionFour "Router"  (kind: device)
  Ninja       NMS-RTR     ─┤
  Unifi       ugw         ─┘
```

This is the same shape as the client spine, one level down. The Halo client
id is the spine for clients; a VersionFour asset type is the spine for what
a thing *is*, and each vendor's vocabulary hangs off it.

Three tables:

- **`asset_types`**, Lindentech's own list. `key`, `name`, `kind`, `sort`.
  Editable, because the right list is a business decision and will change
- **`asset_type_mappings`**, `(source, source_id, source_name) ->
  asset_type_id`. One row per vendor type. `source` is `halo` today,
  `ninja`, `unifi`, `meraki` later
- **`assets`**, the assets themselves, carrying both the vendor's type and
  the VersionFour one, so a wrong mapping is visible and reversible rather
  than baked in at import

### `kind` matters as much as the name

- **`device`**, a thing with a serial number. Router, switch, server
- **`record`**, documentation that Halo happens to store as an asset.
  Backup Information, New User Setup
- **`service`**, a thing bought rather than racked. Domain, ISP, SaaS

Phase 5 overlays Ninja and Unifi data onto `device` rows. It must never try
to overlay a backup runbook, and `kind` is what stops it.

---

## Rules, carried over rather than reinvented

- **No silent auto-mapping. A person confirms every type.** The same rule
  the identity phase already sets for matching a Ninja organisation to a
  client, for the same reason: a name that looks obvious is how the wrong
  link gets made and never questioned
- **An unmapped type still imports.** The asset arrives with its Halo type
  and no VersionFour type, and the screen says so. Dropping it would hide
  the one thing worth looking at
- **Unmapped is a worklist, not a gap.** An unmapped Halo type with 400
  assets behind it is the most interesting row on the screen
- **Suggestions are suggestions.** `NMS_ROUTER` to `Router` can be proposed
  by normalising case and stripping the `NMS_` prefix, with the reasoning
  shown. It is never applied on its own

---

## The proposed starting list

**This is a proposal. Glyn confirms it before it ships**, the same way the
client import filter was.

### Devices

Router, Switch, Firewall, Access Point, Server, Virtualisation Host,
Virtual Machine, Workstation, Laptop, Printer, NAS, SAN, UPS, IP Phone,
IP Camera, NVR, Monitor, Docking Station, Mobile Device, Other Hardware

### Records

Backup Information, Network Information, Voice Information,
New User Setup, Workstation Setup, Offboarding Process

### Services

Domain, Website, Internet/ISP, VPN, SaaS Product, Client Application,
Wireless Network, Security Product, Sim Card

### Suggested mappings, for confirmation

| VersionFour | From Halo |
|---|---|
| Router | `NMS_ROUTER`, `Router` |
| Switch | `NMS_SWITCH`, `Switch`, `NMS Backhaul` |
| Firewall | `NMS_FIREWALL` |
| Access Point | `NMS_WAP`, `Access Point` |
| Server | `NMS_SERVER`, `WINDOWS_SERVER`, `LINUX_SERVER`, `Print Server` |
| Virtualisation Host | `HYPERV_VMM_HOST`, `VMWARE_VM_HOST` |
| Virtual Machine | `HYPERV_VMM_GUEST`, `VMWARE_VM_GUEST` |
| Workstation | `WINDOWS_WORKSTATION`, `Workstations`, `MAC` |
| Laptop | `Macbook` |
| Printer | `NMS_PRINTER`, `Printer` |
| NAS | `Network Storage (NAS)` |
| Mobile Device | `Mobile Device`, `APPLE_IPADOS` |
| Other Hardware | `Other Hardware`, `External Hard Drive`, `Remote Mgmt (IPMI)`, `AgentDevice`, `NMS_APPLIANCE`, `NMS_OTHER`, `CLOUD_MONITOR_TARGET` |

**Deliberately not guessed:** `MAC` against `Macbook` is genuinely
ambiguous, one reads as a desktop and the other as a laptop, and both are
plausible either way. `ProjectService`, `Security Products` and `Sim Cards`
need somebody who knows what Lindentech puts in them. Those arrive unmapped
on purpose.

---

## What the API does

`GET /Asset`, and it does not behave like `/Client` or `/Site`.

- **`page_size` is capped at 50 and larger values are ignored.** 11,717
  assets is 235 pages, which is the difference between a sync that finishes
  and one that gives up
- **`client_id` filters server side.** Client 87 returns 88 assets rather
  than 11,717. This is the whole paging problem solved: fetch per client,
  for the 65 clients that are imported, rather than sweeping everything
- **`toplevel_id` does not filter.** It is accepted and ignored, returning
  all 11,717, which is worse than an error because it looks like it worked
- `includeinactive=true` is needed, as with clients and sites. Without it
  5,326 of 11,717 come back
- `assettype_id` filters too, which is useful for checking one mapping

### Fields worth having

`id`, `inventory_number`, `client_id`, `site_id`, `assettype_id`,
`assettype_name`, `inactive`, `criticality`, `business_owner_name`,
`technical_owner_name`, `username`, `supplier_id`, `contract_ref`.

And the join keys, which matter for phase 5 as much as the asset does:
`ninjarmm_id`, `automate_id`, `auvik_device_id`, `datto_id`,
`passportal_id`, `syncroid`, `device42_id`, `addigy_id`, `itglue_url`.

The list view carries all of the above. Whether a detail call adds anything
worth having has not been checked yet, and should be before the import is
built, the way it was for sites.

---

## Fields VersionFour owns, and mapping a vendor onto them

Proposed 24/11/2026, from Glyn: *"build out the assets we want to capture
in VersionFour, set the fields we care about, and then map those fields
from the PSA or RMM."* Not built. This is the design, written down before
any of it is, because it is the piece that decides whether this product
works for a company that is not Lindentech.

### The thing to get right

**Nobody fills in a form they did not ask for.** Every documentation tool
that has died did so with sixty empty fields per asset. So the test for
this design is not what it can express, it is whether somebody adds a
type and three fields without being walked through it.

### Three tables, and only one of them is new work

```
asset_types          exists. Router, Domain, Backup Information
asset_type_fields    NEW. Which fields a type has, in order
asset_field_map      NEW. Where a field's value comes from, per vendor
```

Values do **not** get a table. They go in `assets.body`, the JSONB column
that is already there, keyed by field key. A documentation platform grows
fields forever, and that is exactly what the header-columns-plus-body rule
was written for.

### A field is deliberately small

| | |
|---|---|
| `key` | `expiry_date`, generated from the label and then fixed |
| `label` | What a person reads |
| `type` | One of a short list, below |
| `required` | Blocks a save when empty |
| `help` | One line under the input, optional |
| `position` | Order on screen |

**Six field types and no more**, until something real cannot be expressed:
text, long text, number, date, yes/no, and a pick list. No formulas, no
conditionals, no nested groups. Every one of those is a small feature that
makes the editor twice as hard to look at, and a documentation platform
wants the editor to be boring.

Each type also needs a **section**, because a Server with twenty fields in
one column is unreadable: fields carry a section name, free text, and the
form draws accordions in order. The accordion vocabulary already exists.

### Mapping a vendor onto a field

`asset_field_map (tenant_id, asset_type_field_id, source, source_path)`.

One row per field per vendor. `source_path` is a path into the vendor's
record, so `inventory_number` or `fields.customfield_42`. Mapping stays
**per field and per type**, not one global table, because `expiry_date`
means different things on a Domain and a UPS.

Four rules, and they are the same rules the rest of the product already
runs on:

- **Hand written beats imported.** A field a person typed is not
  overwritten by a sync. It raises a conflict, the way the client import
  already does
- **Every value says where it came from.** `body` holds the value;
  a sibling `body._source` holds which vendor and when. A field nobody
  can trace is a field nobody will trust
- **A field with no mapping is not an error.** It is a field people type.
  Most will be
- **Absent is not empty.** A mapped field the vendor did not return reads
  as not fetched, not as blank

### Write-back is out, and should stay out

Glyn's call, 24/11/2026, and the right one. VersionFour documents
infrastructure; it does not change it. Writing a field back into Halo
turns a read-only documentation tool into something that can be wrong in
somebody else's system, and the house rule is that a write path is a
separate decision, separately approved, never a convenience added while
building a read.

It would also need Halo to allow the create and map on their end, which is
work outside this codebase.

### The order to build it

1. `asset_type_fields`, and the editor for it under Admin. A type with no
   fields keeps working exactly as it does today
2. The asset detail page, which does not exist yet: today assets are a
   table with no way in. Fields have nowhere to be drawn until it does
3. `asset_field_map`, and the mapping screen beside the type map that is
   already on the Assets import
4. The import filling mapped fields, with the conflict path
5. Asset to process links, which is `'asset'` added to `subject_links`
   and a block on the detail page from step 2

**Steps 1 and 2 are worth doing on their own.** They give hand written
asset documentation, which is most of what ITGlue was actually used for,
and nothing in them depends on the mapping existing.

---

## Built 24/11/2026: steps 1 and 2

`asset_type_fields` (migration 029), the editor under Admin, and an asset
detail page. Steps 3 to 5, the vendor mapping, are not built.

### What changed from the design

**Values went in a column of their own, not in `body`.** The design said
`body`. Reading the import first showed why that was wrong: it writes
`body` wholesale on every update, so a hand typed value living there
would be destroyed by the next sync, silently. `assets.fields` is a
column the import never names, which makes "hand written beats imported"
structural rather than a convention somebody has to remember.

### The type list is now editable, which it was not

Add a type, rename one, set its kind. The routes existed and no screen
used them, so the seeded list was effectively the only list. The client
page's infrastructure sections follow this list, so **adding a type here
is what makes a section appear there** for somebody who is not
Lindentech.

### Three empty states on an asset, because they are three facts

| | |
|---|---|
| No VersionFour type | Nobody has mapped the vendor's type. Names the Halo type and points at the type map |
| Type with no fields | Nobody has said what we capture about this kind of thing. An administrator decides it once |
| Type with fields, none answered | A job, and the header counts it: "0 of 3" |

### Rules the browser does not get to decide

Values are validated server side, and `test/assetFields.test.js` holds
the reasons:

- **A date that is not a real day is refused.** `2026-02-31` parses into
  March and would otherwise be stored as a day nobody typed
- **A pick list only takes its own choices.** Checked on the server, not
  in the dropdown
- **Blank is allowed everywhere except a required field.** A half filled
  record is the normal state of documentation, not an error
- **A blank is not stored at all**, so unanswered and answered-with-
  nothing stay different
- **False is an answer.** It survives, and it counts towards completeness.
  Somebody said no, and treating that as a gap would send them back to a
  question they have answered
- **A value for a field that no longer exists is dropped, not refused.**
  The usual cause is a field removed while a form was open, and losing
  the rest of somebody's typing over it would be worse

### Removing a field hides it, it does not destroy anything

The field is soft deleted and the values stay in `assets.fields` under
the same key. Putting the field back brings them all into view. The
confirmation says so, because the difference between somebody tidying a
form and somebody not daring to is knowing that.

**The key never changes.** It is generated from the label once and then
fixed, because it is what every value is stored under. Renaming "Expiry"
to "Expires on" must not orphan what people typed.

---

## How one asset relates to another

Built 24/11/2026, migration 030. Asked for by Glyn: an iLO manages a
server, a Logitech panel is part of a meeting room system.

**One row, read from both ends.** "A manages B" and "B is managed by A"
are the same fact. It is stored once and the far end renders with the
inverse word. Storing both directions is how two rows that are meant to
agree stop agreeing, and then nobody knows which is true.

Seven relations, each with an inverse, and the short list is deliberate
for the same reason there are six field types:

| | | |
|---|---|---|
| manages | is managed by | An out-of-band controller and the machine it controls |
| is part of | contains | A camera in a meeting room system |
| is installed on | runs | Software or a VM and what it sits on |
| is connected to | is connected to | Symmetric: neither end is the parent |
| powers | is powered by | A UPS, a PDU, and what depends on it |
| backs up | is backed up by | What protects what |
| replaces | was replaced by | So history survives a retirement |

**Both ends must be the same client**, and that is not tidiness. Every
read of client data is checked against one client, so a link spanning
two would be a way to see an asset belonging to a client somebody cannot
open. The server establishes it from the database; the browser's claim
is not consulted.

**A relation the code no longer knows is still shown.** Somebody
recorded it. Losing it because a vocabulary changed would be the worst
possible way to handle a vocabulary change.

**`source` is on the row from the start.** Everything is `manual`
today. When a connector starts inferring topology, a link somebody drew
and a link a machine guessed are different claims and the screen already
says which.

### This is what a rack diagram is made of

Worth building once as a real relationship rather than twice, as a
drawing and a list that disagree. `part_of` and `connected_to` are most
of what a rack needs; what is missing is position, which belongs on the
diagram rather than on the relationship.

### Naming out-of-band management

Recommended 24/11/2026, not yet created: **one** type called
Out-of-band Management, kind `device`, with a Flavour pick list of iLO,
iDRAC, IPMI, XCC, CIMC. Vendor-neutral name, vendor as a field, so Halo
and Ninja have one mapping target rather than five for one idea. BMC is
the shorter alternative and every server engineer knows it.

Video conferencing likewise gets its own type. A Logitech Teams Room is
a **room system** made of several devices, so the type is the room and
the parts hang off it with `part_of`.

---

## What Halo actually holds in a field, read 24/11/2026

Glyn: *"I think we need to consider the field mappings in Halo to
VersionFour. So, we should have asset types to map, then field mappings.
Custom fields etc to whatever."* Right, and the design above was written
before anybody had looked at what Halo returns. Having looked, three
things in it are wrong.

This is a probe of the live tenant, on asset 2 and asset type 111
`WINDOWS_SERVER`. Nothing was written.

### Definitions are cheap, values are not

`GET /AssetType/{id}?includedetails=true` returns a `fields` array: every
field on that Halo type, with `field_id`, `field_name`, `type` and
`sequence`. Fifty-nine types means fifty-nine small calls, and that is
the whole catalogue of what there is to map from. The mapping screen can
be built without touching a single asset.

**`GET /Asset` never returns field values.** Not with `includedetails`,
not with `includefields`, tried both. The values are only on
`GET /Asset/{id}`, in a `fields` array. So reading them for the 7,939
assets behind managed clients is 7,939 requests.

That is the fact that decides the build order. App Service kills a
request at 230 seconds, and the preview sweep already runs close enough
to that to be worth watching. A field value import cannot be a button
that blocks: it is a background job with progress, or it is nothing.

### Three values per asset are already free

`key_field`, `key_field2` and `key_field3` on the cheap list call are
**custom field values**. Which three they are is per type, and
`/AssetType/{id}` names them: on `WINDOWS_SERVER` they are Model, OS
Version and Purchase Cost.

So there are two tiers, and the first one costs nothing:

| | What it reads | What it costs |
|---|---|---|
| Key fields | Three per type, chosen in Halo | Nothing. Already in the sweep |
| Everything else | Every field on the type | One request per asset |

### The type codes, and the one we refuse

Halo declares a field's type as a one character code:

| Halo | Means | Ours |
|---|---|---|
| `X` | text | text |
| `D` | date | date |
| `C` | currency | number |
| `H` | hyperlink | text |
| `10` | rich text | long text |
| `V`, `6` | a lookup list | pick one, choices read from `/Lookup` |
| `P` | **password** | **refused** |

`Remote Access Password` on the server type is a `P`. So is anything else
somebody adds later with the same intent.

**Password fields are not offered for mapping, and the refusal is
visible rather than silent.** They appear in the list, greyed, with the
reason: stored client credentials are a decision this product has not
taken yet, and importing one through a side door is how that decision
gets taken by accident. The house rule is in CLAUDE.md and it is the
right rule. A field somebody cannot see is a field they will assume is
missing and ask for twice; a field they can see refused is an answer.

This is enforced on the server. A `P` field rejected by a dropdown that
does not list it is not refused, it is hidden.

### Three quirks that will otherwise look like bugs

**Fields appear twice.** On type 111, Serial Number (`field_id` 117) is
there at sequence 9 and again at sequence 12, and Manufacturer (146) at
11 and 13. On the asset, one copy carries `value` and the other has no
`value` key at all. Mapping keys on `field_id` and deduplicates; reading
a value prefers the copy that has one.

**A missing `value` key and `value: ""` are different.** Halo omits the
key on a field never set and sends an empty string on one cleared. That
is exactly the absent-is-not-empty distinction this product is built on,
handed to us for free, and it would be a shame to flatten it.

**A declared type is not the data.** `warrantyExpirationDate` is declared
`X`, text, and holds `1796644800000`, an epoch in milliseconds. So a
mapped value is coerced to our type and a value that will not coerce is
recorded as a failure against that asset rather than stored as rubbish or
dropped in silence.

### Two corrections to the design above

**Values do not go in `assets.body`.** That was written before
`assets.fields` existed. `body` is overwritten wholesale by every import,
which is the entire reason hand-typed values got a column of their own.
Imported values need the same protection in the other direction, so they
get `assets.imported_fields`:

```
assets.fields           typed by a person. No import ever writes it
assets.imported_fields  written by the import. No person ever types it
```

One field key, read from both. The person's value wins and is labelled;
the imported value is shown beside it when the two disagree, which is the
conflict a person resolves rather than a silent overwrite. Neither column
can destroy the other, because neither is ever written by the other's
code path.

**`source_path` is the wrong shape.** Halo has no path to a custom field:
it has a numbered array. So the mapping stores a `source_key`, which is
`field:117` for a custom field or `keyfield:1` for one of the free three,
and a `source_label` recording what Halo called it on the day it was
mapped, so a rename in Halo shows as a rename rather than as a field that
vanished.

### The order, revised

1. `asset_field_sources`, the mapping screen, and the key field import.
   This is the whole model and costs no extra requests
2. The per-asset fetch as a background job, with progress and a
   per-client scope so it can be run for one client rather than all
3. The conflict path, once there is something to conflict with

Step 1 is worth having on its own: three real values on every server, a
map that says where they came from, and no new load on Halo.

---

## Built 25/11/2026: step 1, the mapping and the free values

Two tables and a column, in `031_asset_field_sources.sql`.

```
source_type_fields   the vendor's own fields, per vendor asset type
asset_field_sources  which of ours each one fills
assets.imported_fields  the values, beside assets.fields and never mixed
```

### What it does

**Admin, Assets, Fields on a type** now says where each field's value
comes from, and offers the Halo fields on every Halo type mapped onto it.
Reading that catalogue is a button: four Halo types feed Server, and the
read is four small calls and no assets.

Picking a Halo field either maps it onto a field that already exists or
creates the field and maps it in one step, with the type Halo declares.
Nobody should have to type "Serial Number" twice to say the same thing.

### What it is worth, measured

Mapping Halo's **Model** onto a field on Server, then previewing:

```
204 assets would change, every one of them gaining a Model
  0 extra requests to Halo
```

The value rides in on `key_field`, which the import was already fetching
and throwing into `body` as an opaque string. 164 of them had one.

### Four things that were decided rather than assumed

**A password field is refused on the server.** `Remote Access Password`
is in the list, greyed, with the reason. Both routes that could map it
check the type code and return 400, because a field rejected by a
dropdown that does not list it is not refused, it is hidden. There is a
test that says so by name.

**Nothing in the form can turn an imported value into a typed one.** The
input box holds what a person typed and only that. An imported value is a
line underneath it saying where it came from. So pressing Save on an
untouched form writes nothing, rather than quietly claiming Halo's answer
as somebody's.

**A changed imported value is a change.** Without that, an asset whose
own columns match would land in `unchanged`, and the first import after
somebody maps a field would write nothing at all. The preview names them:
`field:model, before null, after PowerEdge R440`.

**Completeness counts imported values.** A field Halo answered is
answered, and reporting a documented asset as empty would be the same
kind of lie as the other way round.

### What is not built

Step 2, the per-asset fetch, and step 3, the conflict path. The model
carries both: `resolveFieldValue` already returns a conflict when the two
disagree, and the screen already says "yours is the one shown". What is
missing is anything that produces a disagreement, because the only values
flowing today are the three free ones.
