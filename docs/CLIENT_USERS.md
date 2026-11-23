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

## The permission this is waiting on

**As of 23/11/2026 the VersionFour application in Halo cannot read users.**
`GET /Users` returns `401` while `/Client` and `/Site` return data, with
these scopes granted:

```
openid email profile offline_access roles
read:customers read:software read:softwarelicensing read:assets all:teams
```

So `read:customers` covers clients and sites on this configuration and not
the people under them. Another Lindentech credential reads `/Users` fine,
so it is a permission on the VersionFour application rather than anything
in the code or the API.

**What to compare:** in Halo, Configuration, Integrations, Halo API, put the
VersionFour application next to whichever one the MCP connector uses and
look at the difference. It will be either a scope that is not on the list
above or a different application login type.

Nothing in VersionFour changes when it is granted.
