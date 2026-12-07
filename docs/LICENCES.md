# Licences, and how they hang off plans and inclusions

A design, for Glyn to pull apart. Nothing here is built.

Glyn, 07/12/2026: "Business Premium is the baseline we will push and you
need Business Premium to be on our cyber plans, or the addons for defender
etc. Defender is a licence, but is needed to deliver email security etc. So,
not sure best way to map that or link it."

---

## Why it does not fit today

VersionFour knows about two kinds of thing, and Defender is neither.

A **system** is a console somebody logs into. Halo, Ninja, Unifi,
ConnectSecure, Intune. It has a vendor, a URL, an owner, and documents filed
against it.

An **inclusion** is something we sell. Email Security, Endpoint Protection,
Vulnerability Management. It sits in a plan and has an included and an
out-of-scope half.

Defender is the third kind. There is no Defender console we administer per
client the way we administer a Ninja organisation, so it is a poor system.
It is not something we sell either, because the client buys it from
Microsoft, so it is a poor inclusion. It is an **entitlement**: a thing the
client either holds or does not, which has to be true before an inclusion
can be delivered.

Forcing it in as a system is what the local development database did, and
the result was two rows that mean something different from every other row
on the screen. That is the drift recorded as question 5 in
`OPERATIONS_GUIDE.md`, and the fix is a third noun, not a fourteenth system.

---

## The shape

Four tables. Three of them are join tables, which is the sign the model is
the right size.

```
licences                    the catalogue
  id, tenant_id
  name                      Microsoft 365 Business Premium
  kind                      suite | product | addon
  vendor                    Microsoft
  sku                       optional, the vendor's own code
  system_id                 nullable: the console it is administered in
  notes

licence_includes            a suite contains products
  parent_licence_id
  child_licence_id

plan_licences               what you must hold to be on this plan
  plan_id
  licence_id
  requirement               required | recommended

feature_licences            what delivers this inclusion
  plan_feature_id
  licence_id
```

**`kind` is three values and they are not a hierarchy.** A **suite** is sold
as one thing and contains others: Business Premium, Business Standard, E3,
E5. A **product** is a thing you can hold, whether it arrived inside a suite
or on its own: Defender for Office 365 P1, Entra ID P1, Intune Plan 1. An
**addon** is a product only ever bought separately on top of something else:
Defender for Office 365 P2 bought over Business Premium.

The distinction earns its place in one screen: when a client is short of an
entitlement, "buy the suite" and "buy the addon" are different sentences and
a person needs to be told which one applies.

---

## What Business Premium contains

The whole point of `licence_includes`. Written once, as rows, rather than
repeated in the text of four inclusions.

```
Microsoft 365 Business Premium  (suite)
  Microsoft Defender for Business          (product)
  Microsoft Defender for Office 365 P1     (product)
  Microsoft Entra ID P1                    (product)
  Microsoft Intune Plan 1                  (product)
  Azure Information Protection P1          (product)
```

That list is from the Microsoft licensing comparison rather than from
anything Lindentech has written down, and it should be checked against what
ECPPro actually reports before it goes in as rows. It is here to show the
shape, not as a fact about any client.

---

## The thing this buys you

**"Business Premium, or the add-ons" stops being a rule.**

Glyn's sentence has an `or` in it, and an `or` in a requirement is usually
the sign that something underneath is modelled wrong. Here it is. Write the
requirement against the **product**, not the suite:

> Email Security is delivered by Defender for Office 365 P1.

Then ask of a client: do they hold Defender for Office 365 P1, either
directly or inside something they hold? A client on Business Premium passes
because the suite contains it. A client on Business Standard plus a
standalone Defender for Office 365 P1 passes because they hold it directly.
Nobody wrote an `or`. The containment did it.

And "you need Business Premium to be on our cyber plans" becomes a
`plan_licences` row with `requirement = required`, which is a different
question from whether any single inclusion can be delivered. The two are
related and they are not the same, and today neither is recorded anywhere.

---

## Where it shows up on screen

**On the plan.** Under the matrix, a short line: what a client must hold to
be on this plan. One row, read from `plan_licences`.

**On the inclusion.** Beside the included and out-of-scope text, the licence
that delivers it. This is the system-of-record rule applied to an
entitlement: Email Security says "delivered by Defender for Office 365 P1"
so that when a client asks why it is not working, the first question has
already been answered on the page.

**On the client.** The one that matters. Their plan, what that plan requires,
what they hold, and the difference. Three states and the third is the honest
one:

> **Holds** Business Premium x42, so Defender for Office 365 P1, Entra ID
> P1, Intune Plan 1 and Defender for Business.
> **Short** nothing.
> **Not checked** since 3 December.

A client who is on MSP Complete and does not hold Business Premium is a real
finding, and today nothing in the product could produce it.

**On the system.** Intune's page lists the licences administered through it.
Intune is both a system and a product, which is correct rather than
duplication: the console is what we log into, the licence is what the client
must hold before we can.

---

## Why this is worth building and not just writing down

Because **a licence is the one precondition a connector can check**.

Everything else in the plan matrix needs a person to confirm it. Did the
quarterly review happen, was the restore tested, was the report sent: all of
those are evidenced at best. But what a tenant is licensed for is a fact
ECPPro already holds, and reading it is a read, not a judgement.

So in the vocabulary of `SERVICE_ASSURANCE.md`, licence coverage is
**measured**. It is the first commitment in the whole datasheet that can be
measured rather than asserted, which makes it the best possible first row to
build: it proves the grades mean something before any of the harder sources
are wired up.

It also produces the cross-client question nobody can answer today:

> 6 clients on a cyber plan are short of the licence it requires.

---

## What is uncertain

**ECPPro is not a connector yet.** It is a system record with no code behind
it. Until it is, the holdings half is typed by hand, and typed holdings go
stale the first time somebody adds four seats. The catalogue and the
requirements are still worth having without it, because they are the part
that does not change weekly, but the client screen should say "not checked"
rather than pretend.

**I do not know Lindentech's actual licence positions**, and I have not
looked. Nothing in this file is a claim about any client.

**The contains list above is from Microsoft's published comparison**, not
from our own records, and Microsoft moves it. It should be checked before it
becomes rows, and the rows should be ours to edit afterwards.

---

## Build order

1. **The catalogue.** `licences` and `licence_includes`, as Lindentech rows.
   An admin screen beside Systems. Perhaps a dozen rows.
2. **`plan_licences`.** One line under the plan. Answers "what do you need to
   be on this plan", which is a sales question asked weekly.
3. **`feature_licences`.** The line on the inclusion. This is what turns
   "Defender is needed to deliver email security" from a thing in Glyn's head
   into a thing on a page.
4. **Client holdings, by hand.** With a checked-on date, drawn honestly.
5. **ECPPro connector.** Holdings become measured, the gap list becomes real,
   and the datasheet gets its first measured row.

Steps 1 to 3 are Lindentech's own structure and change rarely. Step 4 is the
one that rots without step 5, so if step 5 is far off, it is better to do 1
to 3 and stop than to build a holdings table nobody updates.
