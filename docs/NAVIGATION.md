# How VersionFour is navigated

Rewritten 23/11/2026, when the top bar reached eleven items and started
hiding things rather than offering them.

---

## The shape

**Three levels, and each one answers a different question.**

| | |
|---|---|
| The top bar | What kind of work is this |
| A side nav inside a section | Which part of it |
| The page | The thing itself |

```
Overview  Clients  Assets  Processes  Standards  Plans  Onboarding  Admin
```

Eight, and the eighth is only drawn for administrators. Search is in the
header beside them, because searching is not a kind of work, it is how you
get to one.

---

## Why Admin is one item and not seven

Import, Integrations, Audit log and Users were four entries in the top bar.
They have three things in common that none of the others do: they are set up
once and then relied on, they are administrator only, and nobody opens them
in the course of a normal day.

So they are one entry with a side nav:

```
Admin
  People        who can sign in, their team, and the Halo agent sync
  Teams         groups of people
  Roles         jobs people hold
  Systems       where the work happens
  Integrations  the credentials for Halo, Ninja, Unifi
  Import        what gets read from them, and on what schedule
  Audit log     who looked at what
```

**The sections were not rebuilt.** `app.js` moves the existing elements into
the pane at startup, so each keeps its markup and its wiring and only the way
in changes. A second nearly-identical screen is how two screens drift apart,
and the first thing to drift is always the wording of an empty state.

**Teams and Systems were modals** reached from two small buttons on the Users
screen. They are lists that other screens depend on, not dialogs, and a list
behind a button that looks like a tag is a list nobody finds.

### Where the mappings live

The Halo team map is under People, and the asset type map and the agreement
map are under Import. That is not quite consistent and it is deliberate: a
mapping belongs with the screen that is useless without it rather than with
the credential that happens to fetch it. Configuring the Halo connection and
deciding that "Service Desk | Level 2" means "Service Desk" here are
different jobs done by different people on different days.

---

## Why People, not Users

**Because a client's staff are coming.** A client has contacts, and the
moment those arrive, "Users" means two things: people who can sign in to
VersionFour, and people who work at the client.

So the Lindentech side is **People**, under Admin, and it says on the screen
that these are Lindentech's own. The client side will live on the client page
as a section of its own, next to Sites and Assets, because that is where
somebody looks for them. They are not accounts and they never will be: a
client contact cannot sign in to VersionFour.

---

## Teams and roles are different lists

Added 23/11/2026, migration `024_roles.sql`.

| | | |
|---|---|---|
| A team | A group of people | Service Desk, Security |
| A role | A job somebody holds | Technical Account Manager, Patching Coordinator |

Migration 021 had one list holding both, which made Technical Account
Manager a team. It is not: nobody is "in" TAM, somebody **is** the TAM.

Anything accountable can now be a **team, a role or a person**, and the
screen says which with a chip beside the name. They are ordered by how long
the answer survives: a team outlasts a role, a role outlasts the person
holding it.

**Both lists started empty**, on purpose. The seven seeded rows were never
referenced by anything, so splitting them by guesswork would have put
invented decisions in the database where nobody could later tell them apart
from real ones.

A person is **in one team** (`users.team_id`, filled by hand or by the Halo
agent sync) and **holds as many roles as they hold** (`user_roles`). That
asymmetry is the real shape rather than an oversight.

---

## The client page is the other side nav

Stage 3 built it, and it is the pattern Admin now copies: a list of sections
down the left, counts beside them, the thing itself on the right.

```
Client
  Overview  Plan  Standards  Documents  Networks
  Processes  Assets  Sites  Onboarding  Roadmap
```

**A count is absent until something has established it.** A nought drawn for
a section nobody has loaded is a claim rather than a count.

**Sites counts the active ones.** Halo marks a site inactive and keeps it,
which is 39 of 193 here, so the section hides them behind a toggle and says
how many are behind it. Hidden and gone are different, and a list quietly
showing one of six is the same lie as a stale page that looks fresh.

---

## Dialog width

One modal, two widths. A question gets 520px. A dialog that is really a
screen gets 920px and two columns where there is room: a plan inclusion
carries a row per plan, what is covered, what is out of scope, who is
accountable and which systems it happens in, and at 520px that reads as a
column of fragments.

`openModal(title, body, { wide: true })`. Used by the plan inclusion and the
standard, and nothing else yet.

---

## What this does not settle

- **Per-person entitlement.** Everybody who can sign in can open every
  client. Admin being administrator only is a different question and does
  not answer it
- **Where client contacts go**, beyond "a section on the client page". The
  shape of that is stage 5, when Microsoft 365 starts supplying them
- **Whether Overview earns its place** in the top bar. It is the first thing
  anybody sees and it currently says phase 1 is in place, which has been
  wrong for three weeks
