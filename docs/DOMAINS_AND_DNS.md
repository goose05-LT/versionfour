# Domains, DNS and the systems that all claim to know

Written 08/12/2026, from Glyn's brief that morning. Nothing in here is
built yet. It is the shape to build to, and the open questions are marked
as open rather than quietly decided.

---

## The problem, stated once

A domain is not owned by one system. Right now Synergy Wholesale is the
only one we read, so the question has not come up. It is about to, three
times over:

- **Synergy Wholesale** is the registrar. It knows the registrant, the
  expiry, auto renew, the registry status and which nameservers the
  domain is delegated to.
- **EasyDMARC** knows the email security posture: SPF, DKIM, DMARC, the
  policy and whether it is being enforced. It also knows the domain
  exists, and will happily tell us about domains the registrar does not
  hold because the client registered them elsewhere.
- **VentraIP** hosts a lot of our clients' websites and, for many of
  them, the DNS zone itself. It knows the records.

Glyn, 08/12/2026: "EasyDMARC will update email security but will also add
the domain or overlay on the domain if it exists. Same would be if I
imported domains from Easy DMARC and then synergy would overlay and
update."

So: **whoever arrives first creates the record, and everyone after that
overlays onto it.** No source owns the domain. Each owns its own fields.

### This is already how the record works

`assets.imported_fields` is keyed by field, and each entry carries its
own `source`. `replaceImportedFieldsFromSource` was written exactly for
this: it removes that one source's entries and puts the new ones in,
leaving every other source's entries untouched. Halo's facts survive a
Synergy refresh today because of it.

So the storage is done. What is missing is three things:

1. **Matching.** A domain record has to be found by name, across
   sources, without creating a second one. `domainMatch.js` already
   normalises a name; the rule needs to be one shared function that
   every connector calls, not one per connector.
2. **Precedence when two sources claim the same field.** Mostly they do
   not overlap. Where they do, see below.
3. **Creation rights.** Which sources are allowed to create a domain
   record nobody has written down, and against which client.

### Who owns which field

| Field | Synergy | EasyDMARC | VentraIP |
|---|---|---|---|
| Expiry, auto renew, registrar status, ID protect | **yes** | no | only if registered there |
| Nameservers (the delegation) | **yes** | no | no |
| DNS records (the zone) | if the NS point at Synergy | no | if the NS point at Ventra |
| SPF / DKIM / DMARC posture | no | **yes** | no |
| Web hosting, the account it sits in | no | no | **yes** |

The only real overlap is the registrar fields where a domain is
registered at VentraIP rather than Synergy, and the DNS zone, which is
settled by the nameservers rather than by a precedence rule.

**Hand written still beats all of them.** That rule does not change, and
the conflict it raises is a person's to resolve.

### The nameservers decide who holds the zone

Glyn: "I would also go so far if the name servers are in Synergy or in
Ventra, and records should sync and add right."

This is the right instinct and it makes the design simpler, not harder.
The registrar tells us the delegation. The delegation tells us which
system to ask for the zone:

- NS point at Synergy → read the zone from Synergy.
- NS point at VentraIP → read the zone from VentraIP.
- NS point at Cloudflare, Microsoft, the client's own, anything else →
  **say so and read nothing.** "The DNS for this domain is at
  Cloudflare, which we do not read" is a true and useful sentence. A
  blank DNS tab is not.

That last case is the one that matters, and it is the honest-data rule
again: absent is not empty. A domain whose zone we cannot see must not
render like a domain with no records.

**Open:** whether a mismatch is itself an issue worth flagging. A domain
registered at Synergy, delegated to Ventra, with a website at Ventra is
normal. A domain delegated to nameservers nobody at Lindentech
recognises might be worth a chip. Ask Glyn before deciding it is.

---

## Caching and a schedule

Glyn, 08/12/2026: "every time I check on integration hit is reading from
registrar and takes a long time. Should it not cache and be on a sync
schedule every week for example?"

He is right, and the current behaviour is worse than slow. The registrar
preview is a live SOAP read of 347 domains on every visit. It takes about
ten seconds. Switching tabs is already free (the read is held in
`state.registrar.data` for the life of the page) but a reload pays it
again, and so does every other person looking at the same screen.

### What to build

**A `registrar_snapshots` table**, or more likely a general
`connector_snapshots (tenant_id, kind, provider, fetched_at, payload
JSONB)`, because Ninja and Unifi will want exactly this. One row per
provider, replaced on each sync.

**The screen reads the snapshot, never the vendor.** It draws the
fetched-at prominently, because not synced is not up to date and a stale
page that looks fresh is worse than no page. A "Read it again now"
button does the live read, and is the only thing that does.

**A weekly schedule.** Domain expiry and auto renew move on the scale of
months, so weekly is right for the registrar. DNS records move faster;
if we end up syncing zones, that is a separate and more frequent job, or
an on-demand read per domain.

**The schedule stays off until Glyn turns it on.** House rule, and it
holds here: a schedule that starts reading Lindentech's vendor accounts
on its own is not a deploy, it is a decision.

**Open:** whether the weekly sync should also write the facts onto the
documented domain records, or only refresh the snapshot. Writing is what
`refreshDomains` already does by hand. Doing it on a schedule means
imported fields changing under a technician with no one watching, which
is fine (that is what imported means) but should be said out loud on the
screen before it is switched on.

---

## Order of work

1. **Cache and schedule the registrar read.** Biggest win for the least
   new surface, and every later connector benefits.
2. **VentraIP connector.** Read only, same seam as the others:
   `ventraClient.js`, `ventraConnector.js`, a registry line, a
   catalogue row. Overlay onto the domain record. Nameserver-aware
   zone reads.
3. **EasyDMARC overlay.** It is already a connector; what is missing is
   that its domains do not meet the registrar's domains on one record.
   **It is also currently failing: 401 on `/v1/partners/me`** (seen
   08/12/2026). That has to be fixed before any of this matters, and a
   401 on a partner endpoint usually means the key is a non-partner key
   or the account's partner access has lapsed. Check which before
   changing any code.

---

## What is already built and should not be rebuilt

- `assets.imported_fields` keyed by source, with
  `replaceImportedFieldsFromSource` doing a per-source replace.
- `registrarFacts.js`: the field definitions and the issue rules,
  including the one that matters (an expiry is only an issue when
  renewal is not guaranteed).
- `domainMatch.js`: name normalisation and the parent-domain walk.
- The adopt screens, with a filter and a tick all scoped to the filter.
- `certificateInstallations.js`: where a certificate is installed, read
  from both ends.
