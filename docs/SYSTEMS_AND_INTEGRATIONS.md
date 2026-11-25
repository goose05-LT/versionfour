# Systems and integrations are the same things, listed twice

Planned 25/11/2026, not built.

Glyn: *"Systems is systems we add, right. So when we define them it is
how they are used. However some systems will be integrations and there
should be clear information on it out of the box. So if I add an
integration it automatically adds that to systems. It should prefill
all the information on the system, urls, why they are used etc."*

Yes, and the drift has already started. Migration 021 seeded twelve
systems including `halo`, `ninja`, `huntress`, `unifi` and `meraki`,
whose keys are already the connector provider keys. EasyDMARC was
added as a connector on 25/11 and **is not in systems at all**, so the
two lists disagree today.

## The rule it has to obey

**Hand-written beats imported, and imported never silently overwrites
it.** Somebody has written why Lindentech uses Huntress. Connecting
the Huntress connector must not replace that sentence with a marketing
blurb.

So: prefill an empty field, never replace a filled one.

## The shape

`systems.connector_provider`, nullable, unique where set. A column
rather than relying on `key = provider`, because a tenant can rename a
key and the join should survive it.

When a connector is saved for the first time:

1. A system already linked to that provider: **do nothing**.
2. A system whose key equals the provider: **link it**, and fill only
   the fields that are empty.
3. Neither: **create one**, prefilled from the catalogue.

| systems column | from the catalogue |
|---|---|
| `key` | `provider` |
| `name` | `label` |
| `vendor` | needs adding to the catalogue |
| `purpose` | `blurb` |
| `url` | needs adding: the vendor's own site, not the API host |

Two fields the catalogue does not have yet. `vendor` matters because
Meraki is Cisco and Unifi is Ubiquiti, and `url` is the vendor's site
rather than `api2.easydmarc.com`.

## What each screen then shows

**Systems** gains a chip on the rows that are integrations, and a link
through to that integration's page. A system nobody has connected
stays exactly as it is, which is most of them: Intune, Entra, Defender
and SharePoint are systems Lindentech uses and does not read from.

**An integration's Setup tab** links back to its system, so the "why
we use it" and the accountability live in one place rather than being
retyped under Integrations.

## The questions

1. **Disconnecting.** If the Huntress credentials are removed, the
   system stays: Lindentech still uses Huntress. Only the link to the
   connector goes. Worth stating so nobody writes a cascade.
2. **Retiring.** `systems.retired_at` exists. A retired system with a
   live connector is a contradiction the screen should show rather
   than resolve.
3. **Seeding.** Migration 021's twelve are a Lindentech list. A new
   tenant gets them too, which was fine when they were only a list and
   is less fine once they carry connector links. Worth deciding
   whether the seed should stay.
