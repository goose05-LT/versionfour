# People, teams, and where a team comes from

Built 22/11/2026. Migration `023_user_teams.sql`.

Migration 021 gave clients a team and gave standards, processes and
onboarding steps an accountable team. It never gave a team to the people. So
VersionFour could say who was accountable for the security review and could
not say who was on Security.

---

## A team on a user

`users.team_id`, against the same `teams` table everything else uses. There
is deliberately only one. A person can sit in several Halo teams; they are
accountable in one place here, and a list of three teams against a name
answers nothing when somebody needs to know who to ring.

**Two ways it gets there, and they are different facts.**

| `team_source` | Means |
|---|---|
| `hand` | An administrator chose it on the Users screen |
| `halo` | It came from the agent record in HaloPSA |

The screen says which, every time, because "we were told this" and "somebody
decided this" are not the same claim. The column exists so the sync can obey
the rule the rest of the product obeys: **hand written beats imported, and
imported never silently overwrites it.** A sync that finds a different team
for somebody an administrator placed raises it and leaves it alone.

The alternative is somebody's accountability changing overnight because a
Halo team got renamed, and nobody knowing why.

---

## The Halo agent sync

`GET /Agent`, read-only, matched against the accounts that already exist.

### What it will never do

**It does not create accounts.** Administrators pre-create users. Signing in
with a Lindentech account proves who you are; it does not decide you should
have one. A sync that could add accounts is just-in-time provisioning with a
different name on it, and that rule is in `CLAUDE.md` for a reason: this is
the map of every client's infrastructure.

An agent with no account here is listed on the screen, with their address, for
an administrator to act on or ignore. That list is the useful half of the
feature on day one.

### How a person is matched

On the email address, case insensitively, then on the UPN Halo already holds
in its `ad` field. **Never on a name.** Two people called the same thing is a
real possibility, and a wrong match here puts somebody on the wrong team and
nobody notices.

### What it writes

The team, where that team is mapped and the current one was not set by hand.
Alongside it, always: the Halo agent id, the job title, the UPN, what Halo
calls their team **in Halo's own words**, and when it was last read. Halo's
answer is recorded even when it loses the argument, so the screen can say
"ours says Engineer, Halo says Service Desk | Level 2" rather than hiding the
disagreement.

### What it reports rather than acts on

- A team an administrator set by hand that Halo disagrees with
- A Halo team nobody has mapped yet
- An agent with no account here
- An account here that is not a Halo agent
- Somebody disabled in Halo who still has an account here. **This is the
  single most useful line the sync produces**, and it is a report rather than
  an action because suspending an account is a decision

---

## Why there is a map

Halo's teams route tickets. These teams say who is accountable. They are not
the same list and are not meant to be.

Halo's agents between them name sixteen teams, six of which are one team
here: `Service Desk | Corporate`, `| Enterprise`, `| Level 1`, `| Level 2`,
`Service Desk Leaders` and `Triage`. Others, like `Derbarl Internal IT`, are
not one of ours at all.

So `halo_team_map` is a decision an administrator records, the same shape as
the Halo agreement to plan map that already exists, and for the same reason:
the translation is a business decision, it changes, and a guess made in a
migration would be indistinguishable later from a decision somebody took.
**Nothing is seeded.**

Three states, kept apart on the screen:

| | |
|---|---|
| No row | Nobody has looked at this Halo team yet |
| A row with a team | Mapped |
| A row with no team | Deliberately maps to nothing here |

### The team list comes from the agents, not from `/Team`

Halo answers `GET /Team` with eleven teams while its agents name sixteen. A
mapping screen built on `/Team` would be missing the rows somebody needs
most. The same trick the client import already uses for top levels: derive
the list from the records that reference it.

Primary teams only. The sync reads the agent's primary `team`, so offering a
team that is nobody's primary would imply it could change somebody's team
when it cannot.

---

## The permission, and why it is not called what you would expect

**There is no `read:agents` scope in Halo.** Agents come under **`all:teams`**,
which is the scope that also carries `/Team`. Looking for an agent tick box
on the application's permission list is looking for something that is not
there.

The VersionFour application's token comes back with:

```
openid email profile offline_access roles
read:customers read:software read:softwarelicensing read:assets all:teams
```

With `all:teams` granted, `GET /Agent` returns 89 records. Without it, one:
the "Unassigned" placeholder. An earlier run of this code saw exactly that,
which is where the "no permission" message on the screen came from. The
message stays, because an empty list that reads as "there is nobody there"
is the failure this product exists to avoid.

Note what is **not** granted and does not need to be: `all`, `admin`,
`read:tickets`, `read:contracts`, `read:invoices`. VersionFour reads
customers, assets, software and agents, and nothing else.

### The numbers, read on 22/11/2026

| | |
|---|---|
| Agents still here | 36 |
| Disabled in Halo | 53 |
| Halo team names in live use | 14 |

Halo keeps more leavers than staff, which is the ordinary state of an
instance with years of history in it. Two rules fall out of that, and both
are tested:

- **A disabled agent never sets a live person's team.** A leaver's team is
  whatever it was the day they went, and letting that decide somebody's
  accountability turns a stale fact into a current one
- **Leavers with no account here are counted, not listed.** Fifty three rows
  of noise sitting on top of the one list that is actually a job

Asking Halo for disabled agents as well turns fourteen live team names into
twenty four, four of which carry "(Retired)" in the name. Those are kept off
the mapping screen: a decision that cannot change anything is not a decision
worth asking for.

Somebody who left and came back has two agent records. The live one wins,
and the duplicate is said out loud rather than quietly overwriting the link.

---

## Microsoft 365: designed, not built

The intention is that people come from Entra rather than being typed in. It
is not built, and it starts with a decision rather than a build.

**The tension is real.** "Administrators pre-create users. No open signup, no
just-in-time provisioning on first SSO login" is a security rule, and a sync
that creates an account for every licensed Lindentech user is exactly the
thing that rule forbids, run on a schedule instead of at sign in.

There are three honest answers and they are Glyn's to pick:

1. **Suggest, never create.** The sync lists who in Entra has no account and
   an administrator ticks the ones who should. The rule stands, the typing
   goes away, and somebody still decides. This is the one that matches
   everything else in this product
2. **Create from a group.** Membership of one named Entra group creates an
   account. The decision moves into Entra, where somebody still has to make
   it, and the rule becomes "administrators decide, in the directory"
3. **Create from the tenant.** Everybody licensed gets an account. Fastest,
   and it makes the audit log answer a question nobody wanted asked

When it is built, the join is already in place: `users.halo_upn` carries the
UPN Halo holds, and `users.entra_oid` is set on first SSO sign in. The work
is the Graph permission, the decision above, and a screen.

Leavers matter more than joiners here. Somebody who left on Friday should not
be able to open a client's documentation on Monday, and the Halo sync's
"disabled in Halo but still has an account here" list is the first version of
that answer.

### The map suggests, in bulk, and can ignore

Rebuilt 23/11/2026 after the first real use of it. Three things were
wrong, and all three were the same mistake: the screen made somebody do
by hand what it already knew.

**It suggests.** A Halo team whose name matches one of ours matches
itself, and six Halo service desk names normalise onto one Service Desk
here. Where the words differ and the meaning does not, the pairing is
written down rather than guessed: Developers, Solutions and Automations
are Engineer, Finance is Billing, Triage is Service Desk. Every
suggestion says why, and none of them decides: Accept all fills the
screen in and still waits for Save.

**Three are deliberately not suggested**, with the reason on screen.
ALL is Halo's catch all. Derbarl Internal IT is a client's own IT staff.
Administration covers management, accounts and reception, which are
different teams here, and guessing puts somebody on the wrong one.

**It saves once.** Fourteen teams is one decision made fourteen times,
and saving each on its own is fourteen chances to be interrupted. A row
changed and not yet saved is marked, because a screen full of pending
changes that looks identical to a saved one is how somebody closes the
tab and loses the lot.

**A Halo team can be ignored**, which is a fourth state and stronger
than mapping to nothing. Mapped to nothing still matches those agents
and still lists them, which is right for Sales and wrong for Derbarl
Internal IT. Ignored drops them before anything looks at them, and the
screen says how many and from which team so they are not silently gone.

---

## Which clients somebody may see, 03/12/2026

Glyn: "grant access to all clients, grant access to all clients except
XYZ or Only XYZ clients. So, if you add a new client and someone is set
to only xyz they will not be able to see that client. But if someone is
allow all except xyz they will see the new client."

Until this, every signed in person could see every client. That was true
of the code and not true of the comments, two of which said entitlement
was checked on the way out. Nothing checked it, because there was
nothing to check against.

### Three modes, and what tells them apart

| Mode | Sees | A client imported tomorrow |
| --- | --- | --- |
| Every client | all of them | included |
| Every client except the ones named | all but the named | **included** |
| Only the ones named | the named, nothing else | **not included** |

That last column is the whole reason there are two list modes rather
than one, and it is invisible on the day the setting is made. "Except"
is a standing permission with holes cut in it and keeps up with the
client list on its own. "Only" is a fixed list and stays fixed, so
somebody handed three clients to look after does not quietly acquire
the fourth because an import ran overnight.

Everybody is on **Every client** until an administrator says otherwise,
which is exactly what every account already had. A migration must not
take access away from people who are using the system this morning.

### Where it is

- `migrations/048_client_entitlement.sql`: `users.client_access` and
  `user_client_access`. One table for both list modes, because the list
  is the same question in each and what naming a client does is the
  mode. Two places to say the same thing is two places to disagree
- `src/domain/entitlement.js`: the rules, pure and unit tested
- `src/stores/visibility.js`: the same rules as a WHERE clause, so no
  store writes its own version of them
- `src/auth/entitlement.js`: `req.canSeeClient` and `refuse`
- `test/entitlement.test.js`: the rules
- `test/clientEntitlement.test.js`: the real app over a real socket,
  walking every client-scoped route with a real session cookie

### Rules worth not rediscovering

**A client somebody may not see answers 404, not 403.** A 403 says the
row is real, and the list of Lindentech's clients is worth something on
its own.

**Every refusal goes in the audit log.** Everywhere else in VersionFour
the interesting event is a read. Here it is the read that did not
happen, because the 404 means nothing else in the system will ever
mention it.

**The counts are narrowed too.** A chip saying 65 over a list of three
is the number the list was keeping back. So are the site and asset
totals, the top level filter and the team filter, and search counts
what this person can see rather than what exists.

**It takes effect on the next click.** The mode is read from the users
row on every request, so nobody's session is revoked and nothing waits
for an expiry. An access change that waits for somebody to sign out is
an access change that has not happened.

**Nobody hands on access they do not have.** Every client named when
setting somebody's access is checked against what the administrator
doing it can see. A narrowed administrator therefore cannot widen
themselves by naming a client they cannot see; the way out is "Every
client", which names nothing, or another administrator who is not
narrowed.

**An exclusion nobody can see is counted, never named.** The picker is
built from the clients the administrator doing the editing can see, so
a client already named in somebody's access that the editor is not
entitled to gets no row to tick. Naming it would hand over a client
they may not have; drawing nothing at all would be worse again, because
the count would read "except 1" over a list with nothing ticked in it.
So the modal says how many are named and not shown, and whether they
stay in or out. The ids are still held and still saved, so passing
through this screen does not quietly widen anybody; choosing "Every
client" is the one thing that drops them, and the sentence says so.
Found on 03/12/2026 by narrowing an administrator in production and
reopening their own picker, which is the only way this shows up.

**Our own company is outside all of it.** The self row is a clients row
so that documents and assets work on it, and entitlement is about which
of our CLIENTS somebody may see. It is visible to anybody with an
account, and that holds for exactly as long as an account means a
member of staff. The day a client gets their own login to read their
own documentation, this is the line that is wrong, and it needs a role
that cannot reach the self row rather than a longer exception list.

### Not built

- **A reason on the record.** Why somebody is narrowed is in the audit
  log as who changed it and when, not as a sentence on the person
- **Entitlement from the client, rather than from the person.** Teams,
  account managers and TAMs exist on a client, so "everybody on the
  Service Desk team" could be a mode. It would be less typing and more
  to go wrong, and the explicit list is the one somebody can read back
