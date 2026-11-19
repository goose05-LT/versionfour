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
