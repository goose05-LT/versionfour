# VersionFour: build conventions

Lindentech's client documentation platform. It replaces ITGlue, and it
enhances what is documented by pulling live from the systems that already
know: Halo (PSA), NinjaRMM, Unifi, Meraki and others to come.

Read this first, then `docs/BUILD_PHASES.md` for what to build next and
`docs/HALO_CLIENTS.md` for the real shape of the client data.

Aligned with Lindentech's Quotory and Runway builds. Where this file and
Richard's foundations document differ, his wins and this file is wrong: say
so rather than quietly diverging.

---

## The stack

Node 22 LTS and Express. PostgreSQL through `pg` with **plain SQL and no
ORM**. A **vanilla JavaScript single page app** in `/public`: no framework,
no bundler, no build step.

**Dependency light on purpose.** Prefer a small file we own over a package.
Adding a dependency is a decision, not a reflex.

Do not add TypeScript, React, Tailwind, a bundler or an ORM.

---

## Layout

```
src/
  config.js        env to a typed object. The only reader of process.env
  db.js            pg pool, query(), tx(), ConflictError / NotFoundError
  migrate.js       migration runner, also called on boot
  secretbox.js     AES-256-GCM for secrets at rest
  server.js        Express app: thin routes, static files, boot
  auth/            sessions, totp, oidc
  stores/          one module per table. The ONLY place with SQL
  domain/          PURE functions. No database, no network. Unit tested
  connectors/      integration seam: index.js registry + one folder per vendor
  <feature>/       services that orchestrate stores and connectors
migrations/        NNN_name.sql, ordered, append only
public/            index.html, app.js, styles.css
  vendor/          the shared design system, vendored. Do not edit
test/              node --test
scripts/check.js   node --check over every file
scripts/design-system.js  has our copy of the system drifted
```

**Stores** take `tenantId` first, scope every query, and return plain objects
through one `_row()` helper that maps snake_case to camelCase. A route never
queries a table.

**Domain** modules are pure, so they are testable without mocks. The import
filter rules, the client matching rules and the lifecycle rules all live
here, because they are the parts most likely to be wrong and the parts
hardest to see going wrong in production.

**Routes** are thin. **Never trust a computed value from the client.**

---

## Data

- **Every table has `tenant_id`.** VersionFour launches for Lindentech alone
  and may stay that way. The column still goes in from the first migration,
  because adding it later means editing every query in the codebase on the
  same afternoon.
- **`clients` is the spine.** Nearly every other table carries a `client_id`
  as well as a `tenant_id`. A document, an asset, a network, a credential:
  all of them belong to exactly one client, and that is what access is
  checked against.
- **Optimistic concurrency** on anything two people can edit: a `version`
  column, `UPDATE ... WHERE id = $1 AND version = $2`, and a `ConflictError`
  when no row matches. Two technicians editing the same runbook at 2am is
  the normal case, not the edge case.
- **Header columns for what you filter and sort on, a JSONB `body` for the
  rich content.** A documentation platform grows fields forever. This is how
  it grows them without a migration each time.
- **Nothing is hard deleted.** `deleted_at` instead, and unique indexes
  qualified with `WHERE deleted_at IS NULL`. Documentation that can vanish
  without trace is not documentation.
- **Migrations** are ordered `.sql` files, tracked in `schema_migrations`,
  applied on boot. **Append only**: the runner refuses to start if an applied
  file has changed on disk. Fix a mistake with a new migration.
- **Azure note:** Postgres extensions must be allow-listed through the
  `azure.extensions` server parameter. `gen_random_uuid()` is core in PG16
  and needs nothing; `pg_trgm` and friends do.

---

## Auth and security

VersionFour is a higher value target than anything Lindentech has built
before. It is the map of every client's infrastructure, and in time the keys
to it. Treat it that way from the first commit, not from the phase where
credentials get added.

### Inherited from the house rules

- Server side sessions in a Postgres `sessions` table. The cookie carries a
  signed session id and nothing else.
- **Entra OIDC is the primary sign in.** Lindentech's tenant policy blocks
  client secrets on app registrations, so the app authenticates with a
  **certificate (client assertion), not a secret**. Anything that says to
  paste a client secret is out of date.
- **Administrators pre-create users. No open signup, no just-in-time
  provisioning on first SSO login.** Signing in with a Lindentech account
  proves who you are. It does not decide you should have an account.
- **Mandatory TOTP for any password login.** SSO users skip it, because Entra
  has already done it. Password login is the break-glass path.
- **Secrets at rest** go through `secretbox.js`. Connector secrets are
  **masked on read** and **preserved if blank on write**, so nobody retypes a
  secret to change the field next to it.
- API keys are stored as a SHA-256 hash and shown once.
- HTTPS only plus HSTS and `nosniff`. **Behind the App Service proxy
  `req.protocol` reads `http`.** Build absolute URLs from
  `config.publicOrigin`, never from the request, or OAuth callbacks break in
  production and work locally.

### Hiding is not access control

A nav link that is not drawn is not a permission. Every read of client data
is checked on the server before the data leaves it, and a record belonging to
a client the user cannot see returns the same 404 as one that does not exist.

### Specific to this product

- **Client entitlement is checked on every read, not just on the list
  screen.** The failure mode of a documentation platform is not somebody
  breaking in. It is a technician who had a reason to see one client quietly
  having a reason to see all of them.
- **The audit log goes in early, and it records reads.** For most systems the
  interesting events are writes. Here the interesting event is somebody
  opening a client's documentation, so reads are logged too. An MSP replacing
  ITGlue without a read trail has gone backwards on its own compliance.
- **`connector_credentials` is the crown jewels.** One Ninja key reads every
  organisation. One Halo key reads every client. That table is the highest
  value row set in the system and is more sensitive than anything it is used
  to fetch.
- **Connectors are read-only by default.** VersionFour documents
  infrastructure; it does not change it. A write path into Ninja, Unifi or
  Meraki is a separate decision, separately approved, and never a convenience
  added while building a read.
- **Never log a vendor response wholesale.** They carry serial numbers,
  public IPs, wifi keys and user names. Log what was fetched and how many,
  not what came back.
- **Stored client credentials are deliberately not an early phase.** See
  `docs/BUILD_PHASES.md`. Building a password field because it is easy and
  hardening it later is how this product becomes a liability.

---

## Integrations: the connector seam

One shape for every vendor, so adding one is a small file and a registry line.

1. `connectors/<vendor>/<vendor>Client.js`: a `fetch` wrapper with the auth
   header and normalised errors. **No vendor SDKs.**
2. `connectors/<vendor>/<vendor>Connector.js`: `testConnection()` returning
   `{ ok, detail | error }`, plus the methods the feature needs. Pure data
   shaping is exported separately so it can be unit tested.
3. One line in `connectors/index.js`, and the secret-key list in
   `connectorStore`.
4. A catalogue row for the Settings modal: fields, labels, `secret`, `req`.
5. The feature service calls `getXConnector(tenantId)`.

Per-tenant credentials live in `connector_credentials (tenant_id, kind,
provider, config JSONB, enabled)`.

**Every integration is set up the same way, in the same order.** Glyn,
09/12/2026: "when setting up integrations, I want it to be standardised.
So, in admin, connection, then mappings then import schedules etc.
consistency in design and experience." The rail on an integration's page
is three groups and always these three, in this order:

1. **Connection** holds **Credentials**: the fields, the test, nothing
   else.
2. **Mappings** holds **Client matching** first, then the vendor's own
   joining screens. Synergy's Domains and SSL certificates and WHM's
   Accounts and zones are mappings, whatever the vendor calls them: they
   line that vendor's records up against our clients. A new vendor's
   screen goes here rather than inventing a fourth group.
3. **Import schedules** holds one tab per import, each with its own
   schedule inside it.

A group with nothing in it is not drawn, and an integration that reads
nothing yet says so rather than showing an empty group.

**Every integration wears its supplier's logo.** Glyn, 09/12/2026:
"remember for all integrations import the logo of the supplier for
professionalism." One file in `public/logos`, one line in
`logos.json`, and a connector is not finished without it, the same way
it is not finished without a catalogue row. `public/logos/README.md`
has the rules: the vendor's own published mark, self hosted, served
through `<img>` and never inlined, and checked by eye before it is
committed.

**Categories are named for the question, not for the vendor.** Synergy
and WHM sit together under **Domains and hosting**, because somebody
chasing down where a website lives should find both without knowing
which company does which.

**Vendor REST APIs, not MCP.** MCP servers are for conversations. A sync that
runs at 3am with nobody watching calls the vendor's own API directly, where
the error handling, the paging and the rate limits are ours to control.

Treat vendor calls as best effort: report the failure, do not take the
feature down. A Meraki outage must not make a client's documentation
unreadable.

Planned, in order: Halo (PSA), NinjaRMM, Unifi, Meraki.

---

## Honest data

These rules matter more here than anywhere else Lindentech has applied them,
because the whole point of this product is being trusted at 2am by somebody
who has no way to check.

- **Absent is not empty.** "We have not pulled the firewall rules" and "this
  firewall has no rules" are opposite facts and must never render the same.
- **Not synced is not up to date.** Every imported record carries when it was
  last fetched, and the screen says so. A stale page that looks fresh is
  worse than no page at all.
- **Never invent anything about a real client.** No plausible IP ranges, no
  assumed topology, no filled-in serial numbers. If a screen needs data that
  does not exist, the honest empty state is the answer. Ask.
- **The system of record is named on screen.** Every imported field says
  where it came from, so when it is wrong somebody knows which system to go
  and fix. A field nobody can trace is a field nobody will trust.
- **Hand-written beats imported, and imported never silently overwrites it.**
  If a technician typed something and an import disagrees, that raises a
  conflict for a person to resolve. It does not win by being newer.

---

## The baseline: everything is hand-writable, every integration overlays

Glyn, 08/12/2026: "assume integrations wont exist for every platform.
Therefore, everything must have the ability to manually add it, with the
fields we need. We should also be able to add new item in admin add to a
section and add the fields we want, link to things etc."

This is the shape every new thing takes, and it is not optional for the
one you are building next.

- **The hand-written path goes in first, not last.** Before a connector
  exists for a kind of thing, a person can create one, give it the fields
  it needs, file it to a site and link it to other records. A feature
  whose only way in is an import is a feature that documents the clients
  we have integrations for and silently fails the rest.
- **The kinds of thing are data, not code.** `asset_types` and the fields
  on them are rows an administrator edits. `client_sections` is where those
  types appear on a client page, and is also rows. Adding "Printers" to a
  client page is an afternoon in the admin screen, not a release.
- **No integration owns a record.** A connector writes into
  `imported_fields` under its own source name and nothing else. The typed
  value a person entered wins on screen, with the vendor's differing value
  shown beside it as a conflict. Two vendors disagreeing about the same
  field is the normal case, not an error.
- **Every record says where it came from.** `source` is `hand` for
  anything typed here, and a hand-written record never pretends to be
  stale: "never synced" is the wrong sentence for a thing nothing syncs.
  See `addressState` in `domain/sites.js` for the shape of that distinction.
- **The import must leave hand-written rows alone.** Import plans match on
  the vendor's own id, and a row without one is neither updated nor
  reported as missing. Check this explicitly when you write a new import:
  Bourkes is documented by hand and is how you find out you got it wrong.

---

## Branding

**Blue is the action colour, green is the wordmark.** Glyn, 02/12/2026,
with a supplied design system: "Blue everywhere." Buttons, links, selection,
focus, step numerals and section marks are `--accent` `#2563EB`, hovering to
`--accent-strong` `#1D4ED8`. Lindentech green `#9FCF67` and dark green
`#5B9B25` are still defined, and are still the brand, but the only thing on
screen wearing them is the VersionFour wordmark, through `--brand-ink`.

Why the change: the green was never given dark variants, so on a near black
page every filled button was lime with dark ink on it. One blue carries white
text at 5.3:1 filled and reads at 5.3:1 as text on white, which the green
could never do in both forms at once.

All of it is CSS variables on `:root`, and since 04/12/2026 they live in the
shared design system rather than here: `public/vendor/tokens.css`, a vendored
copy of `lindentech-ui`. **Never write a hex value anywhere but that file.**
The one exception in this repository is the `--hero-*` block in
`public/styles.css`, for the document banner, which is deliberately not a
tint of the action colour and so cannot be derived from the shared tokens.

Light, dark or follow the machine, picked in the header and remembered per
browser. The dark palette is written once as `--d-*` variables and applied by
two selectors, `@media (prefers-color-scheme: dark)` guarded with
`:root:not([data-theme="light"])` and `:root[data-theme="dark"]`, so a colour
is still only ever typed once. That is in `tokens.css` too.
`public/theme.js` is ours, and applies the saved choice synchronously in the
head, because a module would be deferred and the page would paint in the
wrong theme first.

Vocabulary: cards with a subtle border, chips for status, one generic
`openModal()`, accordions for long forms, toasts for feedback.

### The shared design system

That vocabulary is not VersionFour's alone any more. It lives in
`lindentech-ui`, a repository beside this one, so that Runway and VersionFour
look like one company's products a year from now and not just on the day they
launched. It holds the fonts, the colour tokens, the dark palette, the shell,
cards, modals, chips, forms, buttons, tables, empty states, notices and sign
in. **Screens are not in it.** A client documentation page and a person's
development record are different jobs: the two applications share a
vocabulary, not a layout.

`public/vendor/tokens.css` and `public/vendor/base.css` are vendored copies,
**never edited here**. Change the system there and run
`node ../lindentech-ui/sync.js .`, which rewrites them and leaves a reviewable
diff in this repository. `npm run check` then asks whether our copy has
drifted, and says so plainly rather than passing quietly when the system is
not on the machine.

`index.html` loads the two vendored files **before** `public/styles.css`. The
order is the whole arrangement: a tie on specificity is settled by which rule
the browser read last, so this application's sheet can override the system and
never the other way round. Copies rather than a package because there is no
bundler and the Content Security Policy is `default-src 'self'`, and because
a VersionFour deploy must never restyle Runway without somebody choosing it.

---

## Azure

See `docs/AZURE.md`. The subscription is **Version Four**, id
`bef9f74f-8e13-4638-88dc-0f42c5bce4db`, and nothing in this project ever
touches another one.

---

## Testing

`node --test`. Pure domain tests always run. Database tests are gated on
`DATABASE_URL` and skip without it. `npm run check` is a `node --check`
syntax gate over every file and should pass before any commit.

---

## House rules that are not about the stack

**Secrets.** Never paste one into chat, a document or a commit. They go in
`.env` locally, which is gitignored, and App Service Application Settings in
Azure. Glyn pastes his own. Anything exposed gets rotated.

**Australian English.** No em dashes and no double spaces in anything a
person reads, including commit messages.

**Do not push or open a pull request unless asked.** Do not run
`npm audit fix --force`.

**Deploy without asking, once it is actually finished.** Glyn, 23/11/2026.
Finished means: `npm run check` passes, `node --test` passes, the thing has
been driven in a browser rather than assumed, and any rows created while
testing have been removed. Then `git archive` and `az webapp deploy`, read
the boot log for the migration, check `/healthz` and the routes, and say
what went up.

This covers deploying and nothing else. **Still ask first** before running
an import against production, before anything that writes to the production
database, before pushing or opening a pull request, and before turning a
schedule on. Those change Lindentech's data; a deploy changes the code that
is already agreed.

If something is half done, say so and do not deploy it. "I am not happy
with this yet" is always available and is never the wrong answer.
