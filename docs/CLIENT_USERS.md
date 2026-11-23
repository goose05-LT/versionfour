# A client's own people

Designed 23/11/2026. Not built. Module 1.

---

## They are not accounts, and never will be

A **user** in `users` is somebody who can sign in to VersionFour. A
**contact** is somebody who works at a client. They are different tables
and different ideas, and the word "users" meant both for about a week,
which is why the Lindentech side is now called People under Admin.

**A contact cannot sign in.** No password, no session, no role. If a client
ever gets a portal, that is a separate decision with its own threat model,
and it does not start by quietly giving these rows a `password_hash`.

---

## Halo already knows

`GET /Users?client_id=43` returns what is needed, checked against the live
API on 23/11/2026:

| Halo | What it is |
|---|---|
| `id`, `name`, `firstname`, `surname`, `title` | who they are |
| `emailaddress`, `phonenumber`, `mobilenumber` | how to reach them |
| `site_id`, `site_name`, `client_id` | where they sit |
| `inactive` | whether they have left |
| `isimportantcontact` | Halo's own key contact flag |
| `isserviceaccount` | a shared mailbox rather than a person |
| `is_prospect` | not a customer yet |
| `linked_agent_id` | this contact is also a Lindentech agent |
| `other1` to `other5` | Halo custom fields, in use: "Como", "Sales Admin", "South Perth", "Full Time" |
| `lastupdate` | when Halo last changed them |

### `azureoid` is the one that matters most

Every contact carries the **Entra object id**. That is the join to
Microsoft 365 already populated, by somebody else, for free. It is the
reason the overlay below is tractable rather than a name-matching exercise.

---

## The filter, on the way in

A client import without a filter brought in every client Lindentech has
ever billed, and the filter is what made it usable. Contacts are the same
shape of problem and worse: there are more of them, and a lot of them are
not people.

Filtered on the way in, with the same preview-then-apply the client import
uses, and the same rule that **what was left out is listed with the reason**:

- **Inactive.** Somebody who has left. Default out, but visible, because
  "who used to be the contact" is a real question
- **Service accounts.** `isserviceaccount`. Default out
- **Prospects.** `is_prospect`. Default out
- **Sites.** A contact belongs to a site, and a client's sites are already
  filtered
- **Important contacts only**, as an option. Halo's own flag, and for a
  large client it may be the only sensible import

---

## Typed by hand, and synced is better

Both, with the same rule the rest of the product uses: **hand written beats
imported, and imported never silently overwrites it.**

A contact typed here carries `source: 'hand'`. One from Halo carries
`source: 'halo'` and the agent id. When a sync disagrees with a
hand-written field, it reports rather than overwrites.

The honest nudge belongs on the screen: a contact typed here is a contact
Halo does not know about, which means the service desk will not see them.
Better to fix Halo. The screen should say so without refusing.

---

## Overlaying more than one source

Glyn's idea, 23/11/2026: any integration that knows about people should
overlay what it knows, with one being the main one.

Halo says who the contact is. Microsoft 365 says whether their account is
licensed, whether MFA is on, when they last signed in, and whether they are
blocked. The Partner portal says something else again. **These are facts
about the same person from different places, and they are not in competition
for most fields.**

So the shape is:

- **One contact row per person**, with the identity fields owned by a
  **primary source**, which is Halo today
- **One row per source per contact** holding what that source knows, when
  it was last read, and the key it was matched on
- **A field says which source it came from**, the same way every imported
  field in this product already does

**Matched on `azureoid` first, then on the address, and never on a name.**
Two people called the same thing is a real possibility and a wrong match
here puts somebody else's phone number next to a name.

**Where two sources disagree on the same field, both are shown.** Halo says
`sales.admin@bourkes.com.au` and Microsoft says the account is disabled:
that is not a conflict to resolve, it is the single most useful thing the
page can tell anybody. A product that silently picks one would be hiding
its best feature.

---

## Built 23/11/2026

The permission was granted the same afternoon, and the first real import
read **11,353 contacts across the 65 managed clients** and brought in
**2,507**.

| Left out | |
|---|---|
| 7,660 | have left, according to Halo |
| 981 | are service accounts rather than people |
| 204 | have no email address in Halo |
| 1 | has something in the email field that is not an address |

**2,406 of the 2,507 carry an Entra object id**, so the Microsoft overlay
has a join on 96% of them before that work starts.

Two things the real data taught, which no amount of design would have:

- **A Halo email field can contain akanksha.** It is validated as an
  address now, the raw value is kept, and it is counted apart from a
  missing one, because one is a gap and the other is a mistake somebody can
  fix in Halo this afternoon
- **Eleven addresses appear against more than one Halo record.** Both come
  in, because Halo has both and collapsing them here would invent a
  decision nobody took. The preview names them so somebody can fix Halo

A second run straight after the first reported 0 new, 0 changed, 2,507
already right, which is the test that matters.

### There is no API user field in Halo

Checked against 3,257 live contacts: no `isapiuser`, no `api_user`, no
`issystemuser`, and `use` is "user" on every single one. What Halo has is
`isserviceaccount`, which somebody ticks, true on 2,321 of the 3,257, and
it misses things like "Team Board Room System".

So there is a fifth switch that guesses from the name: API, scanner,
no-reply, board room, directory sync and so on. It is **off by default**,
and **everything it catches is listed by name** rather than sampled,
because a pattern that silently removes people from a contact list is the
worst thing in that file.

Run against all 2,239 contacts that pass the default filter, it catches
**16, with no false positives**: boardrooms, meeting rooms, two scanners,
a no-reply, a quarantine mailbox, and three childcare rooms at Subicare.
The one false positive the tests caught before it shipped was "Api
Nguyen", who is a person, so a bare "api" no longer matches: it has to be
API-something, or api in an address.

### Tightening a filter does not reach back

A filter decides what comes in. It does not remove what a looser one
already brought, and somebody ticking "leave out board rooms" expecting
the board rooms to vanish needs telling that they are still there. The
preview lists them under "Already here, and the filter would now leave
them out", and they stay exactly as they are.

### Where the filter lives

Admin, Import, Users. It sits **above the run history**, because
configuration is what somebody came to do and history is what already
happened. It was below, at 1023px down a 950px screen, which is the same
as not existing.

The import is called **Users** rather than Contacts, because that is what
Halo calls them and Halo calls Lindentech's own people Agents. Two
imports, the same two words the source system uses.

### A way back into Halo

Every contact from Halo carries a link to its own page there, built from
the address in the connector rather than a constant: Lindentech gets
https://lindentech.halopsa.com/customer?userid=16872, and anybody else
who connects their own Halo gets theirs. The browser never sees the
connector config; the link is built on the server.

Four of them now, each from a URL Glyn pasted:

| | |
|---|---|
| Contact | `/customer?userid=16872` |
| Client | `/customers?&clientid=84` |
| Site | `/customers?&clientid=84&mainview=client&inactive=false&hideinternal=false&siteid=375` |
| Asset | `/assets?id=1691` |

Note `customer` singular for a contact against `customers` plural for a
client, and the `?&` that Halo's own address bar produces. Both are
reproduced rather than tidied: the form with evidence behind it is the
one that works.

A site carries its client as well as itself, because Halo opens the
client and then selects the site within it. A site whose client id is
missing gets no link, because half a link is no link.

The asset URL Halo produces also carries selid, sellevel and selparentid,
which are the asset group tree the person had navigated through rather
than anything about the record. VersionFour does not hold them, so the
link is the record on its own.

**Still no link for an agent.** Nobody has pasted one and the path would
be a guess. A link that 404s is worse than no link, because somebody
clicks it at 2am and concludes the record is gone.
