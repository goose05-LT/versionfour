# VersionFour on Azure

Nothing here exists yet. This is the plan, and the gotchas already paid for
on Runway so they do not get paid for twice.

---

## The subscription

**Version Four**, id `bef9f74f-8e13-4638-88dc-0f42c5bce4db`.

On 19/11/2026 this file was briefly edited to say the subscription was
called `aLTas`. That was wrong. `az account list` had served a **stale
cached subscription list**, and the name only came good after `az logout`
and a fresh `az login`. If the name here ever disagrees with what `az`
reports, log out and in before believing `az`.

VersionFour touches this subscription and no other. Runway lives in Conduit,
and the two must never be confused, because `az` silently reuses whatever
subscription it was last pointed at and a resource created in the wrong one
looks completely normal until the bill arrives.

**The default subscription on Glyn's `az` is `Nerdio Demo Account`, not this
one.** A fresh `az login` leaves it there, and the interactive subscription
picker is easy to skip past. Anything run without `--subscription` or a
preceding `az account set` lands in the wrong subscription and looks
completely normal while doing it.

**Set it explicitly at the start of every session, and check it before
anything that creates or deletes:**

```bash
az account set --subscription bef9f74f-8e13-4638-88dc-0f42c5bce4db
```

```bash
az account show --query "{name:name, id:id}" -o table
```

---

## The resources

Created 19/11/2026. These exist.

| What | Actual |
|---|---|
| Resource group | `versionfour-rg`, Australia East |
| App Service plan | `versionfour-plan`, Linux B1, Australia East |
| Web app | `versionfour-lindentech`, Node 22 LTS, Australia East |
| Database | `versionfour-db`, PostgreSQL 16 Flexible, Burstable B1ms, **Australia Southeast** |
| URL | `https://versionfour-lindentech.azurewebsites.net` |

**The database is in a different region from the app, and that was forced.**
Burstable `Standard_B1ms` is refused in all three Australia East zones on
this subscription, with `SkuNotAvailable`, even though the SKU listing claims
it is available in every one of them. Australia Southeast is non-zonal for
Burstable and took it first time. The cost is a few ms of latency between the
app and its database. If somebody later raises the Burstable quota in
Australia East, moving the database back would be a clean win.

App Service settings: **Always On**, HTTP/2, startup command
`node src/server.js`.

---

## Who can reach it at all

Locked down on 23/11/2026. **Two IP addresses, and everybody else gets a
403 before the application sees the request.**

| | |
|---|---|
| `14.203.189.66/32` | Lindentech office, priority 100 |
| `202.52.54.223/32` | Glyn's home, priority 110 |
| everything else | Deny all, added automatically by Azure |

**Kudu inherits the same list** (`scmIpSecurityRestrictionsUseMain: true`),
so deploys, log streaming and the Kudu console only work from those two
places as well. One list, so the two cannot drift apart.

This sits in front of sign in rather than replacing it. Entra, the sessions
and the audit log are unchanged, and a request from an allowed IP still has
to sign in like any other.

**Both halves were checked on the day, from both sides.** `/healthz` answers
`200` from the office. A phone on mobile data gets Azure's own unstyled
`Error 403 - Forbidden` page, not a VersionFour screen. Proving the allow
from inside is half a test: a rule that lets the right people in and nobody
out is the failure that looks exactly like success.

```bash
az webapp config access-restriction show -g versionfour-rg -n versionfour-lindentech
```

```bash
az webapp config access-restriction add -g versionfour-rg -n versionfour-lindentech --rule-name "Somewhere" --action Allow --ip-address 1.2.3.4/32 --priority 120
```

Three things to know before this bites somebody.

- **The home address is residential and will change.** When it does, the
  site stops answering from there and nothing will say why. The symptom is a
  bare Azure 403 page rather than a VersionFour screen
- **The way back in is the management plane, which this does not touch.**
  The Azure portal, the Azure mobile app and `az` keep working from
  anywhere, so a wrong rule is always fixable from a phone
- **Nothing else needed an exception.** The connectors are outbound only,
  there are no inbound webhooks, the nightly sync runs inside the app, and
  Always On and platform health checks come from inside App Service and are
  not affected. No health check path is configured

---

## Deploy

```bash
git archive -o app.zip HEAD
```

```bash
az webapp deploy -g versionfour-rg -n versionfour-lindentech --src-path app.zip --type zip
```

Migrations apply on boot, so there is no separate migrate step. Check
`/healthz` after every deploy.

**No need to ask first**, as of 23/11/2026, once the work is actually
finished. See the house rules in `CLAUDE.md` for what finished means and
for the things that still need asking: an import against production,
anything that writes to the production database, a push, and turning a
schedule on.

**Deploy from the office or from home.** Kudu is behind the same IP allow
list as the site, so a deploy from anywhere else fails on the upload rather
than on the build. If `az` asks you to sign in again first, that is
conditional access expiring the CLI token and not the allow list:
`az login --tenant b431d9eb-f158-4a6a-a09d-dab4f79db809`.

`git archive` deploys **committed** work only. An uncommitted fix is not in
the zip, and the deploy will succeed while shipping the old code.

**Check the routes, not just `/healthz`.** A route that answers `401` is
mounted and still guarded. A `404` means it did not deploy, and `/healthz`
says `ok` either way because it does not touch them.

**A deploy carries files, not rows.** Anything seeded by a migration arrives;
anything imported into the local database does not. After the 21/11/2026
deploy production had the asset types, the technology domains and the
standards, and zero assets, because the 7,939 locally were imported locally.

### The local port is 4040, not 3000

Changed 23/11/2026, because 3000 is taken by another application on
Glyn's machine. `PORT` and `PUBLIC_ORIGIN` in `.env`, with the same
defaults in `.env.example` and `src/config.js` so a fresh checkout with
no `.env` lands on the same port rather than the one that clashes.

**The Entra app registration still lists `localhost:3000`.** It has not
been changed, because that is an edit to an identity configuration
rather than a deploy. It costs nothing today: Entra is not configured
locally, so local sign in is the break-glass password path, which does
not use a redirect URI. Before anybody tries SSO locally, run the
`az ad app update` above, which keeps the production URI and replaces
the local one.
---

## Gotchas already paid for on Runway

- **`az login` reuses a cached sign in.** A stale refresh token fails with
  `AADSTS70043` and logging in again does not necessarily fix it. `az logout`
  first, then log in. Lindentech conditional access caps the token at six
  hours, so a long session will hit this mid-job. `az account show` keeps
  reading the cache and looks healthy while every real call fails
- **A stale sign in also serves stale subscription names.** `az account list`
  reported this subscription as `aLTas` for a whole session. After a logout
  and fresh login it read `Version Four`, which it had been all along
- **Kudu basic auth is disabled by Lindentech tenant policy.** Leave it
  alone. Deploy through `az webapp deploy`, read logs through
  `az webapp log tail`
- **App Service overlaps instances during a deploy.** For a few seconds there
  are two of everything, including any scheduler. Anything that must happen
  once needs the database to enforce it, not a code check
- **Behind the App Service proxy, `req.protocol` reads `http`.** Build
  absolute URLs from `config.publicOrigin` or OAuth callbacks break in
  production while working perfectly on localhost
- **Postgres extensions must be allow-listed** through the `azure.extensions`
  server parameter. `gen_random_uuid()` is core in PG16 and needs nothing
- **Unref the scheduler timer** if one is ever added, or the process ignores
  SIGTERM and every deploy waits out the shutdown timeout

## Gotchas paid for on VersionFour itself

Both of these cost time on 19/11/2026, creating the resources above.

- **"Specified SKU is not supported in this region" can be a lie.**
  `az postgres flexible-server list-skus -l australiaeast` lists
  `Standard_B1ms` as supported in zones 1, 2 and 3, and the create still
  failed with that message when Azure picked the zone itself. Pass `--zone`
  explicitly and try each one. A failed create leaves the server in
  `Dropping` for several minutes and holds the name while it does, so a
  retry has to wait the drop out rather than fire straight away.
- **`--database-name` is rejected** by `az postgres flexible-server create`
  unless `--node-count` is there too, because it only applies to elastic
  clusters. Create the server, then the database separately. The CLI exits
  non-zero, so do not bury the create inside a command chain that ends in
  something else: the chain's exit code will be the last command's and the
  failure reads as success.

---

## Copying content up

A deploy carries files, not rows. Anything typed into the local app stays
local, and after the first deploy of a new screen that gap is a day of
somebody's typing.

`scripts/copy-plans-to-production.mjs` copies the plan matrix. It reads the
production connection string from App Service through `az`, so nobody pastes
a secret, never prints it, is idempotent, and deletes nothing. It **refuses**
if anything in the plan tables points at a standard, a technology domain, a
process or a client, because those are seeded or imported separately in each
database and do not share ids, so such a row would land on the wrong thing
silently.

Reaching the production database needs a firewall rule, which stays a human
action: opened by hand and closed by hand.

```bash
az postgres flexible-server firewall-rule create --resource-group versionfour-rg --server-name versionfour-db --name temp-plan-copy --start-ip-address <your ip> --end-ip-address <your ip>
```

```bash
node --env-file=.env scripts/copy-plans-to-production.mjs --dry-run
```

```bash
node --env-file=.env scripts/copy-plans-to-production.mjs
```

```bash
az postgres flexible-server firewall-rule delete --resource-group versionfour-rg --server-name versionfour-db --name temp-plan-copy --yes
```

**Close the rule straight away.** It is the production database, and the rule
is open to whatever sits behind that address until it goes.

`--check` reads this machine only and reports what would be copied, without
touching production or needing the firewall open at all.

Two things that cost time on 21/11/2026 and are both one-liners:

- **The flag is `--name`, not `--rule-name`.** `az` rejects the whole command
  with `unrecognized arguments` and does not suggest the right one
- **On Windows `az` is `az.cmd`,** which Node will not spawn directly. A
  script calling it gets `spawnSync az ENOENT`, which says nothing about why.
  Going through the shell as one fixed string fixes it, and avoids the
  deprecation Node raises for an args array plus `shell: true`

---

## Secrets

The Postgres admin password, `APP_SECRET` and the Entra certificate never go
in the repo, in a document, or in chat. They live in App Service Application
Settings, and locally in `.env`, which is gitignored.

Glyn pastes his own. Anything exposed gets rotated.

**Do not connect to the production database directly without asking first.**

---

## Entra

One app registration for sign in. **Certificate client assertion, not a
client secret**, because Lindentech tenant policy blocks secrets on app
registrations.

Created 19/11/2026:

| What | Value |
|---|---|
| Display name | `VersionFour` |
| Tenant | `b431d9eb-f158-4a6a-a09d-dab4f79db809` (Lindentech) |
| Application (client) id | `f0caa7a4-affe-418a-b087-3b3baa44ea4d` |
| Sign in audience | `AzureADMyOrg`, single tenant |
| Certificate thumbprint | `45BA3A3BC7DB52D8366C552127972F2A9114DAB0` |
| Certificate expires | 18/11/2028 |
| Redirect URIs | `http://localhost:3000/auth/callback` only. **Local now runs on 4040**, so SSO against this registration does not work locally until the URI is added. Break-glass password login is unaffected |

The private key is in `.env` as `ENTRA_PRIVATE_KEY`, and nowhere else. It was
generated locally and never left this machine. **If that file is lost the
certificate has to be replaced**, which is `az ad app credential reset`
against the app id above.

Both redirect URIs are registered as of 19/11/2026:
`https://versionfour-lindentech.azurewebsites.net/auth/callback` and
`http://localhost:3000/auth/callback`. Adding another means repeating the
whole list, because the command replaces rather than appends:

```bash
az ad app update --id f0caa7a4-affe-418a-b087-3b3baa44ea4d --web-redirect-uris "http://localhost:4040/auth/callback" "https://versionfour-lindentech.azurewebsites.net/auth/callback" "https://<the new one>/auth/callback"
```

**Production has no password path.** `PASSWORD_LOGIN_ENABLED` is `false`
there, so Entra is the only way in and a break-glass password cannot be used
even if one is set.

### The first user

Administrators pre-create users and nothing in the app creates the first
one, so a new deployment starts with a seeded tenant and nobody who can sign
in. Bootstrapping it means reaching the database directly, which is the one
thing this file says to ask about first. The way it was done on 19/11/2026:

```bash
az postgres flexible-server firewall-rule create --resource-group versionfour-rg --server-name versionfour-db --name temp-bootstrap-admin --start-ip-address <your ip> --end-ip-address <your ip>
```

Then `scripts/user.js create <email> "<name>" --admin` against the production
`DATABASE_URL`, and immediately:

```bash
az postgres flexible-server firewall-rule delete --resource-group versionfour-rg --server-name versionfour-db --name temp-bootstrap-admin --yes
```

That open question is now closed: the Lindentech tenant is the only tenant
these subscriptions belong to, so VersionFour signs in against the same one
as Runway.

---

## Knowing a deploy landed, 26/11/2026

`/healthz` reports the commit:

```bash
curl -s https://versionfour-lindentech.azurewebsites.net/healthz
```

```json
{"ok":true,"service":"versionfour","build":{"commit":"a5756da","subject":"..."}}
```

Compare it with `git rev-parse --short HEAD`. If they differ, the deploy
did not land, whatever the command printed.

`build.json` and `public/app.js` are marked `export-subst` in
`.gitattributes`, so `git archive` writes the commit into both. The
working tree keeps the placeholder and calls itself `local`.

It is here because of 26/11/2026: `az webapp deploy` failed on an expired
refresh token under conditional access, the error scrolled past the tail
of the output, and the check meant to catch it grepped the served file
for a phrase that turned out to be split across two comment lines. So a
deploy was reported as live while production ran the previous build.

**`az login` expires every six hours** under the tenant's conditional
access policy. The failure is `AADSTS70043` and it is not a deploy
problem.

The browser carries the same stamp and compares itself to `/healthz` at
sign in, so a page held in an old tab says so and offers a reload rather
than silently missing whatever was added since.

## The custom domain, 07/12/2026

`versionfour.com.au` is Glyn's. The shape agreed on 7 December 2026:

| Host | What it is |
| --- | --- |
| `app.versionfour.com.au` | the application |
| `versionfour.com.au` | redirects to `app.`, until there is a marketing site to put on it |
| `www.versionfour.com.au` | redirects too |

**Why the application is not on the bare domain.** Moving it off later
means changing the Entra redirect URI, invalidating every cookie and
breaking every bookmark. Moving a marketing site onto a free bare domain
costs nothing. Do the cheap one later. An apex can also only be an `A`
record to a fixed IP, while `app.` is a `CNAME` that follows the app if
Azure moves it between stamps.

**What was already there.** The apex and `www` pointed at Shopify
(`23.227.38.65` and `shops.myshopify.com`). Mail is live and goes to
Microsoft 365 (`versionfour-com-au.mail.protection.outlook.com`), so
**the MX records are not ours to touch**. The domain is not a verified
domain in Lindentech's Entra tenant, so it sits in a different Microsoft
365 tenant: worth knowing before anybody wants `@versionfour.com.au`
sign-ins.

### The DNS, at nameserver.net.au

| Type | Name | Value |
| --- | --- | --- |
| CNAME | `app` | `versionfour-lindentech.azurewebsites.net` |
| TXT | `asuid.app` | the custom domain verification id |
| A | `@` | the App Service inbound IP |
| TXT | `asuid` | the same verification id |
| CNAME | `www` | `versionfour-lindentech.azurewebsites.net` |
| TXT | `asuid.www` | the same verification id |

```bash
az webapp show -g versionfour-rg -n versionfour-lindentech \
  --query "customDomainVerificationId" -o tsv
```

### The order, which matters

1. DNS, and wait for it to resolve
2. `az webapp config hostname add` for each of the three
3. `az webapp config ssl create --hostname <each>`, the free managed
   certificate. Basic B1 supports it, so there is no cost
4. The new redirect URI into the Entra app registration
5. `PUBLIC_ORIGIN` and `REDIRECT_HOSTS` app settings, which restarts it
6. Sign in on the new name

**Four before five.** Change `PUBLIC_ORIGIN` first and sign in breaks,
because `config.entra.redirectUri` is derived from it and Entra rejects
a redirect URI it has never been told about.

The `azurewebsites.net` redirect URI stays registered. It is the way
back in when a custom domain or its certificate breaks, which is also
why `redirectAliasHosts` works from a named list and never bounces that
host.

The session cookie is scoped to the host, so changing `PUBLIC_ORIGIN`
signs everybody out once. That is the whole cost of the move.

### REDIRECT_HOSTS

```
REDIRECT_HOSTS=versionfour.com.au,www.versionfour.com.au
```

Empty by default, so the code is inert until the names exist. `validate()`
refuses a list containing the application's own host, because a redirect
loop is cheap to catch here and miserable to diagnose in a browser.

### Done, 07/12/2026

All three names are live and `PUBLIC_ORIGIN` is
`https://app.versionfour.com.au`. The certificates are App Service
managed, GeoTrust, renewing themselves, valid to 7 June 2027.

Two things that cost time and will again:

**`az webapp config ssl bind` is broken** in the CLI build on this
machine. It fails with `object of type 'NoneType' has no len()` before
it sends anything, and `az webapp config ssl create` prints a
`JSONDecodeError` traceback while actually succeeding. Bind through the
REST API instead:

```
PUT /subscriptions/{sub}/resourceGroups/versionfour-rg/providers/Microsoft.Web/sites/versionfour-lindentech/hostNameBindings/{host}?api-version=2023-12-01
{"properties":{"siteName":"versionfour-lindentech","hostNameType":"Verified","sslState":"SniEnabled","thumbprint":"..."}}
```

Thumbprints come from `az resource show --resource-type
Microsoft.Web/certificates --name <host> --query properties.thumbprint`.

**A restart overlaps.** For a few minutes after an app setting changes,
some requests are still answered by the previous process, so a check
can report the old behaviour and be believed. `/healthz` returning
`ok` is not proof the new settings are live: it was answered by the old
process. Test something only the new configuration can produce. Here
that was the bare domain returning 302 rather than the page.
