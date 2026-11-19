# VersionFour on Azure

Nothing here exists yet. This is the plan, and the gotchas already paid for
on Runway so they do not get paid for twice.

---

## The subscription

**Version Four**, id `bef9f74f-8e13-4638-88dc-0f42c5bce4db`.

VersionFour touches this subscription and no other. Runway lives in Conduit,
and the two must never be confused, because `az` silently reuses whatever
subscription it was last pointed at and a resource created in the wrong one
looks completely normal until the bill arrives.

**Set it explicitly at the start of every session, and check it before
anything that creates or deletes:**

```bash
az account set --subscription bef9f74f-8e13-4638-88dc-0f42c5bce4db
```

```bash
az account show --query "{name:name, id:id}" -o table
```

---

## Proposed resources

Mirroring Runway, which works. Names and region to be confirmed before
anything is created.

| What | Proposal |
|---|---|
| Resource group | `versionfour-rg`, Australia East |
| App Service plan | `versionfour-plan`, Linux B1 |
| Web app | `versionfour-lindentech`, Node 22 LTS |
| Database | `versionfour-db`, PostgreSQL 16 Flexible, Burstable B1ms |

App Service settings: **Always On**, HTTP/2, startup command
`node src/server.js`.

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

`git archive` deploys **committed** work only. An uncommitted fix is not in
the zip, and the deploy will succeed while shipping the old code.

---

## Gotchas already paid for on Runway

- **`az login` reuses a cached sign in.** A stale refresh token fails with
  `AADSTS70043` and logging in again does not necessarily fix it. `az logout`
  first, then log in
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

Redirect URIs are registered explicitly as `https`.

Open question: whether VersionFour uses the same Lindentech tenant as
Runway. Assumed yes, since it is the same staff signing in.
