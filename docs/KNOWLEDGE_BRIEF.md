# Documents, processes and standards: the brief

Written down 25/11/2026, before any of it is designed, so the words do
not get lost between now and then. Glyn's requirements, then the
questions they raise. **Nothing here is built.**

---

## What he asked for

> I will want to tackle the documentation design as I need the
> document, processes and standards to be easy, with the why etc.
>
> Standardisation when doing the assessment should be a three button
> thing, and the steps on finding it should be the process or
> documentation and the recommendations and remediation should be
> pre-defined and ready to map to an existing initiative that can be
> reused.
>
> Documentation should be simple, rich text builder, with the overview,
> steps section and internal notes and maybe tags and links etc. Review
> date. Needs to not be the narrow frame you have but it needs to be a
> proper Knowledge document.

## What that is asking for, in pieces

**The assessment is three buttons.** Answering a standard for a client
should be one decision, not a form. The weight is in what sits behind
each answer, not in the answering.

**How you find out is a link, not a paragraph.** "The steps on finding
it should be the process or documentation": the method for checking a
standard is a process or a document that already exists here, pointed
at, rather than retyped into the standard. One place per fact.

**Recommendations and remediation are pre-defined.** When a client
fails a standard, what to do about it is not written fresh each time.
It is chosen from a set, and it maps onto **an existing initiative that
can be reused**, so the same remediation across forty clients is one
thing with forty clients attached rather than forty copies.

**A document is a knowledge document, not a form.** Rich text, with:

| Section | |
|---|---|
| Overview | what this is and why |
| Steps | how it is done |
| Internal notes | what we do not show the client |
| Tags | |
| Links | to other documents, processes, assets, clients |
| Review date | when somebody has to look at it again |

**And it must not be the narrow frame.** The current editor is a column
in the middle of a page. A knowledge document needs the width of the
screen.

## Questions it raises, for the day we start

Written down rather than assumed, because the last two days have been a
lesson in that.

1. **What are the three buttons?** Met, not met, and what: not
   applicable? Partly? Unknown? Today's assessment has more states than
   three, and which three is a decision about what Lindentech actually
   needs to record.
2. **Is an initiative a new thing or an existing one?** There is a
   remediation concept in the onboarding and plan work already. If
   something here is already an initiative under another name, it
   should not get a second table.
3. **Rich text means a format.** Stored how, rendered how, and what
   happens to it when it is exported into a client report. This is the
   decision that is hardest to change later.
4. **What links to what?** Document to process, document to asset,
   document to standard, standard to document. The link table exists;
   the question is which of these are real and which are speculative.
5. **Review date on what?** Documents only, or processes and standards
   too, and what happens when one lapses: a flag, a list, a nag.

## The rule that applies here more than anywhere

A knowledge document that is out of date and does not say so is worse
than no document. Whatever this becomes, the review date has to be
visible on the document rather than in a report nobody opens.

---

# Built, 26/11/2026

Glyn, after the site page: "yes documents. I dont like the big green
banner for new document... I need documentation broken into technology
domains. Documents should have tags... The why in documentation doesnt
make sense, only in standards and process. So, should have overview,
pre requisites, then the how to do or steps section. Maybe internal
notes. Tags and review date and author and version... I like the idea
of enforcing a naming convention... How do people find universal how to
guides versus specific to that customer? That is the key piece."

## What was already here and never shown

Most of the brief was built and invisible. `documents` has carried
`domain_id`, `review_due`, `created_by`, `version` and a `status` since
migration 022; `document_versions` has held the full history with an
author and a change note, with a restore endpoint behind it; and
`subject_links` has carried documents since 026. The screens showed
almost none of it. Two columns were genuinely missing: `tags` and
`scope`.

## The ten kinds were the actual bug

`note, runbook, how-to, configuration, access, licensing, backup,
contact, supplier, exception` is two lists wearing one name. Half say
what shape the document is and half say what it is about, so nothing
filed properly: "backup" was a kind, a technology domain and a tag at
the same time, and somebody choosing between "runbook" and "how-to"
was being asked a question with no answer.

**Shape is the kind. Subject is the technology domain and the tags.**

Three kinds: **How to**, **Troubleshooting**, **Reference**. The first
two have enforced prefixes, typed for you rather than demanded of you:
"how to restore a file" is accepted and becomes "How to restore a
file", because the convention is the point and the shift key is not.
A Reference is named for the thing, so "Backup design" rather than
"How to back up", and a Reference wearing a How to prefix is refused
with the reason, because picking the wrong kind is the actual mistake
and renaming it would hide it.

Documents written before this are **not renamed**. They keep their kind
visibly, and the page says so.

## No Why

Dropped, on Glyn's call. A standard exists because of a reason and a
process is a decision about how the business runs. A runbook is a
sequence, and a Why heading on one is a box people fill with the
overview twice.

A new document starts with headings rather than a blank page:
Overview, Prerequisites, Steps, Internal notes. Internal notes is
marked **not for the client** where somebody is typing, rather than in
a setting nobody opens.

## The key piece: universal versus this client

A document is either about one client, or it is how we do a thing
everywhere. `scope` says which.

Universal documents live in **Knowledge**, in the header, grouped by
technology domain with a search over title, summary and tags, and the
tags in use as a way in. They also appear on **every client's**
documentation in a group of their own called *Applies everywhere*,
labelled "not written for this client". They are counted in **nobody's
coverage**: a client with 38 universal guides and nothing written about
them has nothing written about them, and the screen says so.

They are owned by the tenant's own company row, so "every document
belongs to exactly one client and that is what access is checked
against" stays true. Which row that is appears on no screen.

The catalogue documents are universal, because that is what they are:
how a client is matched to an organisation is true at all of them.

## Checklists

Asked and answered: steps live in the document, and ticking them is
not saved there. Somebody actually doing it for a client is an event
with a person, a date and an audit trail, and this product already has
those in processes and onboarding runs. Saved ticks on a document
would be two technicians overwriting each other.

## The narrow frame

Gone. A document takes the width of the screen: the client rail is put
away while one is open. Sections are edited **in place**, at the width
of the page, rather than in a dialog narrower than the thing it is
editing. The New document control is a small button like every other
add button rather than the green slab it was.

## Still not done

- Links from a document to a process, a standard or a system exist in
  the API and on the page as "What this supports". Nothing yet goes the
  other way from an integration.
- A client that does a universal thing differently cannot yet say so on
  the universal document. The link table would carry it.
- Backups of all this, which is the next thing Glyn asked for.

## The dialog, again, 26/11/2026

Glyn, with a screenshot of the New document dialog: "this is what i
see when I create. Looks too narrow and not what i asked for."

Right, and it was the same mistake twice in one afternoon. The section
editor was moved onto the page and the thing that *makes* a document
was left as a 600px column of seven stacked fields that somebody has
to get through before typing a word.

**Creating is a page now.** The title at the size it will be read at,
the headings it will start with shown before it exists, and the filing
beside it: kind, tags, technology domain, status, review date. One
button, "Create and start writing", which lands on the document.

**The details moved beside the document too.** No Edit details dialog:
kind, status, domain, tags, review date and site are controls in a
column next to what you are writing, and each saves on its own as soon
as it changes. Changing the review date and changing the domain are
two separate decisions, and batching them behind one Save is what made
it a form in the first place.

What is left in a dialog is **Rename**, deliberately: the title is the
one edit the naming convention has an opinion about, and it is worth a
moment's thought rather than a stray keystroke in a field you are
tabbing past.
