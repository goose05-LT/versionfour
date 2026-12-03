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

---

# The editor, 27/11/2026

Glyn: "Hard to edit as you need to select edit on each section. Should
be edit and write in each section. The rich text editor is boring. Do
I need a third party or can we build our rich editor for images, links
fonts headings etc. html option. I would want my documents to always
have a specific layout to make reading easier. Check lists etc."

## Our own, and it does not store HTML

Three reasons, in the order they matter:

1. **Storing HTML means owning a sanitiser** for the highest value
   table in the company. Documentation gets pasted in from vendor
   portals all day, and a sanitiser is a thing you are wrong about
   once. `public/markdown.js` renders a small markup into real DOM
   nodes with `createElement` and `textContent`, so there is no path
   from what somebody typed to something that runs. Nothing to
   sanitise, because nothing is ever parsed as HTML.
2. **The CSP is `script-src 'self'`.** An editor from a CDN is blocked
   outright, and vendoring TipTap or Quill means a bundler, which this
   project does not have and does not want.
3. **Plain text survives.** The version history stays readable, a diff
   between two versions means something, and a client report can be
   built from it without unpicking somebody's markup.

`public/app.js` is a module, so the browser and `test/markdown.test.js`
read the same file. There is no second copy to drift.

## What it supports

Headings, bold, italic, inline code, links, bullets, numbered steps,
checklists, notes, fenced code and tables. Ten buttons, each one a
pure function in markdown.js that returns the new text and where the
cursor lands, so the awkward cases are tested rather than discovered.

**Not fonts and not colours.** Glyn in the same message: "I would want
my documents to always have a specific layout to make reading easier."
Those two pull against each other and the layout wins. Headings are
the same size in every document, prose is set to a 76 character
measure, tables and code take the full width because they are read
across. Nobody is choosing Comic Sans at 2am.

**Not images yet.** They need somewhere to store them and an access
check on the way back out, which is Azure Blob plus a route, and that
is its own piece of work. The writing hint says so rather than letting
somebody find out by pasting one.

**A link is checked before it is drawn.** `javascript:`, `data:`,
`vbscript:` and protocol-relative URLs are rendered as the words
somebody typed rather than as a link. Tested.

## Reading and writing, not Edit on every section

One toggle for the whole document. In writing mode every section is a
box with a toolbar above it and no Edit button anywhere; it saves when
you leave the box and two seconds after you stop typing, and says
which has happened. The boxes grow with what is in them.

A new document opens in writing mode, because the first thing anybody
does with an empty document is write in it.

## Checklists: the boxes are a list, not a tally

Written a day apart, and the second day is the right one.

**Day one**, ticking saved on the document, with the author in the
version history. **Day two**, Glyn: "should checklists live in
documents or really in processes as processes are a way of working
and that will link to documents?"

In processes. The tick on a document was wrong in three ways:

- it was shared by every client that reads the document, so a
  universal guide ticked once read as done at all sixty-five;
- nobody ever unticks, so next month the document claims everything is
  already done;
- what it recorded was that somebody edited some text, not that a job
  was done for a client on a date.

`checklist_runs` has existed since migration 009 and has all three
things a tick needs: a client, a snapshot of the steps as they were
when the run started so editing the template mid-run changes nothing
somebody already ticked, and per item `ticked_by`, `ticked_at`,
`skipped_at` and a skip reason, because skipping is a result and a
different one from not having got there.

So a document's `- [ ]` renders as a list of things to confirm, with
no input element anywhere in it, and a line underneath saying where
they get confirmed. The document is the recipe. The process is the way
of working, and it points here.

## Still not done

- Site notes use the same section shape and still render as plain
  text. They should go through the same renderer.
- Images, per above.
- A client that does a universal thing differently still cannot say so
  on the universal document.

---

# The join, 27/11/2026

"Yes, wire it." Both directions, between a document and the process
that runs it.

## From the document: Doing it

A document linked to a process gets a card that offers the run.

- **A client's document**: the client's own copy of that process is
  found by template id, and the button says "Run this for ABC Hygiene
  Restoration". It starts a run and lands on it.
- **The client has not adopted that process**: said out loud, with
  where to adopt one. The process existing and this client having a
  copy of it are different facts.
- **A universal document**: a run belongs to a client and this one
  belongs to none of them, so it says runs start from a client's
  Processes rather than offering a button that would have to ask which
  client in a dialog nobody expected.

`processService.listForClient` now returns `templateId`. Without it
there is no way to get from "this document is the how-to for the
onboarding process" to "start that process for this client", which is
the whole point of linking them.

## From the run: the how-to, inline

Each step of a run shows "Show the how-to" when its template step is
linked to a document, and opens the document's written sections under
the step, rendered properly, where the ticking is. Closed to start
with, because ten steps with ten open runbooks is a wall, and fetched
the first time it is opened because most steps are ticked without
reading anything.

A step whose document is one screen away is a document nobody opens.

`GET /api/links/:subjectType` is new: every link of one subject type
in one call, so a ten step run draws in one round trip rather than
eleven. The store has answered that in one query since it was written.

A `step_ref` is `standard:<template step id>` for an inherited step
and `extra:<id>` for one a client added. Only the first can carry a
link, because the link lives on the template.

## Driven, and it found one

Starting a run from a document drew the entire run into a hidden
section: the run existed, it was correct, and nothing was on screen,
because a run lives on the Processes screen and the client page was
still the one showing. Found by pressing the button rather than by
reading the code. It switches views now.

---

# The editor, designed, 27/11/2026

Glyn, with two screenshots: "On creating i dont like this long create
and start writing... Then the document section looks real early
2000's. It does not flow, looks clunky. The sections are hard to
differentiate... The buttons for things dont look like a rich editor.
Do some research on this and then look at design. We should require
the least amount of clicks etc. the process to add and paste images
etc is important."

## What the research says

Practitioner consensus rather than measured evidence, and the sources
are mostly vendor blogs, so it was taken as direction and not gospel.

- A **fixed toolbar at the top** is the pattern for structured
  documents; bubble toolbars on selection suit free-form writing.
  Many libraries now ship fixed, bubble and floating and let the
  product choose.
- **Slash commands and block menus** are how modern editors make
  their own capabilities discoverable while somebody works.
- **Pasting an image** means a listener on the editor, checking the
  clipboard for image types, `preventDefault` so the browser does not
  also paste something, then an upload and an insert at the cursor.
  Two known traps: inserting twice, and losing the cursor while the
  upload is in flight.

Taken: the fixed toolbar and the paste handler. Left for now: slash
commands and a bubble toolbar, because one strip that works beats
three ways of doing the same thing, and the markup shortcuts already
work while typing.

## What was actually wrong

Four cards, each with a bordered heading field, its own ten button
toolbar, a Saved chip and a Remove button. That is a form with four
rows. The fix was mostly subtraction:

- **Headings are headings.** The field has no border until you hover
  it, and no background until you are in it.
- **Nothing between sections but space.** The borders went.
- **One toolbar**, sticky at the top, acting on whichever section has
  the cursor. Icons, grouped: text, lists, inserts, image.
- **Controls appear when you are in a section.** Four Remove buttons
  down the side of a document is four invitations to delete
  something.
- **Click a paragraph to write in it.** No Edit button, no mode
  switch: the reading state and the writing state are the same words,
  same size, same place, so the page does not jump when you click.

## Adding one: two questions

What kind, and the title. They are the two that cannot be answered
later, because the kind decides what the title has to look like and
which headings arrive. Enter creates it. Everything else is beside
the document afterwards.

## Images

Paste, drop, or the one toolbar button that is not markup. The bytes
go to Postgres and come back through a route that checks the
document's client, because an image on a client's runbook is that
client's documentation and a URL anybody can open is the same leak as
an unchecked client page. See migration 043 for why not Blob: the
read has to be proxied either way, and one database means one
restore, which matters more given backups are next.

5 MB each, PNG, JPEG, GIF or WebP. An image from anywhere else in the
markup is drawn as its words rather than a broken icon, because the
CSP is `img-src 'self'` and always will be.

Driving it found the filename cleaner eating the name:
`switch-port.png` arrived as `w-.`, because the character class had a
doubled backslash in it. The name is the alt text, so that was a
screenshot with no description.

---

# The Role Card look, 27/11/2026

Glyn, with the lab page open next to the editor: "still bland and
hard to see how you created a lab for me yesterday and it breaks
sections... the editor is better. But really it is boring and not
appealing to look at."

The answer was already written down, in
`~/.claude/skills/lab-builder/references/house-style.md`. The lab he
likes is built to **the Role Card look**, which is Lindentech's house
style for anything it hands a person: green bands with a tag on the
right, a green rule under a heading, bold dark green lead-ins, green
table heads with tinted alternate rows, grey italic footnotes, and
grey squares for things to tick. A document on screen should look
like a document on paper, because they are the same documents.

So that style is now the renderer, and nothing about the markup
changed:

| Written | Drawn |
|---|---|
| the section heading | a green band, bold white, with its chips as the right hand tag |
| `## Stage` | a heading with a green rule under it |
| `### Thing` | a card: tinted panel, green bold title, runs to the next heading |
| `**Lead in.** the rest` | the lead-in in dark green |
| `*one line on its own*` | a grey italic footnote |
| a table | green head, white bold, alternate rows tinted |
| `1.` steps | green numerals |
| `- [ ]` | a grey square |

Internal notes are banded in the warning colour rather than the
brand, so which half of a page is ours is obvious at a glance.

The tints are `color-mix` over the brand variables rather than new
hex values, so colours are still typed once at the top of
`styles.css` and dark mode needs no second set.

Escape now saves a section and steps out of it, because clicking
somewhere harmless is not a keyboard.

# Why that was wrong, and what the page is now, 27/11/2026

Glyn, on the result: "gross. Sorry, this looks like comical.
Complete redesign of the document please."

He was right, and the mistake is worth keeping because it is an easy
one to make twice.

**A handout is not a screen.** The lab he likes is built to the Role
Card look, and that look works because the lab is a sheet of paper
with nothing around it. The green bands are what give it structure
when there is no application to do that job. VersionFour already has
a header, a rail, cards and chips. Put the same bands inside that and
you get four green stripes down a page that is already full of
furniture, which is what a 2004 intranet looks like.

What makes the lab good is not the green. It is the hierarchy: one
clear level per thing, a wide measure, and a lot of space. The
redesign takes the hierarchy and leaves the decoration.

## The page

**One sheet, one rail.** The document is a sheet of paper: a single
surface, 52px margins, the page colour behind it. Everything that is
*about* the document rather than *in* it moved off the sheet into a
quiet rail with no borders: the filing, what the document supports,
and the process it is the how-to for. It was five stacked cards.

**The title is the field.** 30px, typed where it is read. Renaming
was a dialog containing one box, for something already on the screen.
It is a textarea rather than a text input, so a real title wraps
instead of being cut off at the width of the box. The one line that
shows in the list is typed the same way, directly under it.

**One line of small print.** The kind, the status, where it came from
and when it is next read: chips and one line with dots between, not
four paragraphs. What is *wrong* with the document, if anything, is a
line with a coloured edge rather than a filled banner.

## A section

A heading, 4px of brand in the margin, and what it says. Between two
sections there is a hairline and a lot of air, which is how a
document separates them on paper. The margin mark goes dark green
while you are typing in that section, which is the whole of "you are
editing this one", and amber on the section the client never sees.

## What stayed

The house style still shows where it belongs at small sizes: the
green table head, the dark green lead-in at the start of a paragraph,
the green numeral on a numbered step, the grey italic footnote. A
`###` card is now an edge and a tint rather than a full box, so three
of them on a page still read as one page. Green is an accent again,
which is what an accent colour is for.

The toolbar is a pill rather than a bar, sticky inside the sheet, and
opaque, because a see-through strip scrolling over a heading is worse
than a loud one. Its icons are quiet until the sheet is in use.

## The width, 27/11/2026

Glyn, on the redesign: "now that is getting better but the narrowness
is not what we want. Remember no narrow boxes like this throughout."

The sheet had a 1160px cap and was centred inside it. On a wide
monitor that left about a third of the screen empty on each side and
put the document back in a column, which is the thing the redesign
was supposed to get it out of. The cap is gone: the sheet takes the
pane, the rail is 280px beside it, and the prose has no measure.

That is a deliberate trade. A 76ch measure is easier to read and it
is also a narrow box with white space around it instead of a border,
so it had to go. The text is 16px with more leading to carry the
longer line. If a measure ever comes back it belongs on a very wide
screen only, and it should be 110ch rather than 76.

A textarea sized to its own content is sized to the width it had at
the time, so the title and the one line under it are grown again on
a window resize. Without that, making the window narrower cut the
title off inside a box one line tall, which is what the textarea was
there to prevent.

## A bar on every section, 27/11/2026

Glyn, with a Halo KB article beside it: "can we have each section have
a top bar similar to what you see to help seperate sections."

Each section now starts with a 3px bar in brand green that reaches
both edges of the sheet, and the heading sits above a faint hairline.
The 1px grey rule between sections and the 4px mark out in the left
margin are both gone: the hairline was the same grey as every other
hairline in the application, so it read as one more rule rather than
as where a section starts.

The bar carries the state the margin mark used to. Amber on the
section the client never sees, dark green on the one being typed in.

This is not the filled green band that got the first attempt called
comical. A band is a block of colour behind a heading and it competes
with the words; a bar is a divider and it separates them. The
difference is whether the colour is behind the text or beside it.

The bar reaching the edge of the sheet means cancelling the sheet's
own padding, so that number is now `--sheet-pad` on `.doc-sheet` and
is typed once.

A section heading is a textarea for the same reason the document
title is: "Step 1: approve overtime, time in lieu and leave requests"
is a real heading and a one line field showed the first half of it.
Enter finishes the heading rather than putting a return in it.

## Pills, 27/11/2026

Glyn, on the bar: "nah needs to be almost like pills per section if
that makes sense."

So the sheet stops being a piece of paper and becomes the column the
cards are stacked in: no background, no border, nothing of its own.
What the document is called and what is wrong with it is the first
card. Every section is a card after it, rounded, with the same 3px
bar across the top, and the page colour showing in the gap between.

Four goes at the same problem, which is worth writing down:

1. A filled green band behind every heading. Too loud, and it put
   colour behind the words.
2. A 1px hairline between sections. Too quiet: the same grey as every
   other hairline in the application, so it read as one more rule.
3. A coloured rule across the page. Right colour, still not a
   container, so a long section still ran into the next one.
4. A card. Which is what the Halo article was doing all along.

Two things that bite when a stack of cards replaces one page. A grid
track is as wide as its widest child wants to be, so one wide table
inside one card pushed every card past the edge of the window:
`grid-template-columns: minmax(0, 1fr)` on both the sheet and the
section stack. And `.doc-head` was already a class on this screen, a
flex row used by sites, so the header card is `.doc-top`.

## Before you start, the editor where you are, and when to read
   it again, 02/12/2026

Glyn, four things at once: "I think we need to combine the Overview
and pre reqs... Pre reqs would be a list item on the side or sitting
at the top? Something really easy to see right... I would also look
to have the editor show under each section. As I have to scroll to
the top to add a heading etc... Review dates should be set to be 12
month on last review... we should be able to set that in the backend
or override at document level... Another thing I want for the whole
platform is to be able to middle click and open in new tab."

### Prerequisites stop being a section

A how-to now starts with Overview, Steps and Internal notes. The
fourth one is gone, because a prerequisite is not prose. It is a
short list of things that must be true before the job starts, and a
section of free text is the wrong shape for a list somebody has to
check off at 2am.

They live in a card of their own above Overview, called "Before you
start", with one line and an Add button. Not in the rail: the rail
is grey labels about the document, and "you need Xero access" is not
about the document, it is the first thing the job needs.

They are drawn as empty squares, not checkboxes, and they do not
tick. The tick belongs to a process run, and that decision has not
changed; the card says so underneath. An empty card says "Nothing
listed. That is not the same as needing nothing: it means nobody has
said", because absent is not empty.

In the body they are `prerequisites: [{ key, text }]` beside
`sections`, deduped, capped at twenty, and `bodyForStorage` is the
one place that decides what reaches the column. Two routes,
`POST /:id/prerequisites` and `DELETE /:id/prerequisites/:key`, so
adding one is not a whole-document save and cannot lose somebody
else's paragraph.

Existing documents are not rewritten. "How to replace a failed UniFi
access point" still carries a hand-written Prerequisites section,
and it still renders as the section it is. Hand-written beats
imported, and a template change is not a reason to edit what
somebody typed.

### The editor sits under the heading it edits

One toolbar at the top of a long page means scrolling back to it to
make a heading. So the toolbar is inside the section, shown when
that section is being written in and hidden otherwise, and the focus
handler closes any other open one so there is never a choice of
which toolbar is live.

### Three decisions about reviewing, not one field

"Review every twelve months" is three separate facts and they are
kept separate.

- The tenant period, in `settings` under `document_review`, set in
  Admin, Documents. One small number, so settings is the right home.
- The document override, `documents.review_months`, nullable. Null
  means "use whatever Admin says", which is a different fact from
  "twelve months, chosen deliberately", and the select shows the
  difference: blank reads "Every 12 months, as Admin says".
- The date itself, `review_due`, which is just a date.

"Read it just now" is a button rather than a date picker, and the
new date is worked out on the server from the server's clock. A
technician with a wrong machine clock must not be able to push a
review out a year by pressing a button.

Changing the tenant period moves the review date of every document
that has not overridden it, so it gets its own audit action,
`document.review.period.changed`.

### Middle click, everywhere

A `<button>` cannot be opened in a new tab. The nav, the side navs
and every document row were buttons, so they are anchors now, with a
real href built by `routeHref(...)` and `openable()` doing the rest:
left click with no modifier is handled in the page, and ctrl, cmd,
shift, middle and right click are left alone for the browser.

That only works if the href means something on a cold load, so
`restoreRoute` learned `#/clients/<id>/documents/<docId>` and
`#/knowledge/<id>` and opens the document straight off, and
`openDocument` writes its own route. Opening the admin section in a
second tab while staying on a document is now the ordinary browser
behaviour rather than something the application has to offer.

## Reviewing, as an act rather than a date, 02/12/2026

Glyn: "The review should be a button called review document which
should only be able to be reviewed by people with the role of
reviewers etc. It should pop up with approved or something like is
this still current and their note and then save. That should show in
the review logs. If not current then it would put into a re-write. Or
maybe it needs to be archvied with reason like obsolete. No longer
our way etc."

### What was wrong with what was there

A review date was a field, and a button in the rail said "read it
just now" and pushed the date out. That records that somebody pressed
a button. It does not record that anybody read anything, and it
cannot answer the question an auditor asks, which is who said this
was still right and when. The button is gone.

### Three outcomes, because "not current" is two facts

- **Still current.** The clock starts again from today.
- **Needs a rewrite.** A note is required, and the date deliberately
  does not move. Saying a document is wrong must not be the act that
  makes it look attended to.
- **Retire it.** A reason is required, from four we can count:
  obsolete, no longer our way, another document covers it, it never
  applied here. Status goes to superseded and the review date is
  cleared, because a retired document in somebody's overdue list is a
  job nobody should do.

Glyn offered the last two as alternatives. They are not alternatives:
a document that is wrong and still needed wants rewriting, one that
should not be here wants retiring, and the difference is the whole
decision. So the reviewer picks.

### The log is the record, the date is derived from it

`document_reviews` has no version column and no `deleted_at`, which
is the only table here that does not. A review log somebody can edit
answers a different question from the one it is asked. Correcting a
review means reviewing again, and both rows stay.

Each row records which version was read. A document reviewed at v8
and edited to v11 since has been reviewed, but not this, and the
screen says so rather than showing a tick over a page nobody has
checked.

The review row is written before the document is touched. If the
follow-on edit fails, a review that happened is still recorded.

### Who may review

An administrator always may, so that the morning the only reviewer
leaves is not the morning nothing can be approved. Beyond that it is
whichever of the tenant's own roles Admin has ticked, under Admin,
Documents. Not a role key written into the code: which jobs exist at
Lindentech is Lindentech's to type, and migration 024 emptied that
list on purpose.

Nothing ticked means administrators only. That is a real setting and
the screen says so, rather than leaving the card looking unfinished.

The button is drawn for everybody, with a tooltip saying who may use
it, and the server refuses either way. Hiding is not access control,
and a button that is simply missing teaches nobody that reviewing is
a thing somebody has to do. A refused attempt is audited.

### Placeholders that said nothing

Two bits of wording Glyn picked up in the same message. "Before you
start" now says underneath what it is for: what has to be in place
before this job can be finished. And the line under the title said
"One line, for the list", which assumed you knew which list. It says
what it is for and where it shows.

## Site notes are documents now, 02/12/2026

The first item on the "still not done" list from 27/11, and it had been
sitting there because it looked like a rendering job. It was not.

A site's notes were already the same thing as a document: sections in
the same shape, in the same JSONB `body`, behind the same three routes
with the same optimistic concurrency. What sat on top of them was a
different screen. It drew what somebody typed as the characters they
typed, so `**Front door.**` read as asterisks and a numbered list read
as "1." at the start of a line. Changing a word meant an Edit button
per section and a 600px dialog.

That dialog is the thing the document screens spent a week getting out
of. Leaving one standing on the site page meant a person had to learn
this application twice, and the half they would meet first is the one
at the front door of a client's building.

So there is one editor. `SECTION_HOMES` holds the four facts that
differ between a document and a site's notes, and everything else is
shared: the renderer, the per-section toolbar, click a paragraph to
write in it, save on blur and two seconds after you stop typing, and
Escape to save and step out.

Site notes get Reading and Writing, like a document, and deliberately
not the same remembered choice. Somebody who has been writing runbooks
all morning is still reading when they open a site.

**No images on a site note.** The bytes would need a route that checks
the site's client on the way back out, and the one that exists checks
a document's. So the image button is not drawn, the paste and drop
handlers are not wired, and `SECTION_HOMES` says why rather than
leaving somebody to find out by pasting a screenshot of a comms
cupboard. That is the obvious next piece here.

### One real bug, found by the refactor

Adding or removing a section sent `doc.version`, the number the page
was drawn with, while writing in a section advances the version
through `live.version`. So: type a paragraph, then press Add a
section, and the save was refused as somebody else's edit. Both now
send `live.version`. It was on documents as well as sites, and the
only reason it had not been reported is that most people reload
between the two.

## Instead of the universal one, 02/12/2026

Glyn, with a client's documentation open: "There should only be a link
to universal document or a universal document. Any exceptions should
be flagged differently."

A client's own document can now name the universal one it stands in
for: `documents.instead_of_id`, migration 047. A nullable column
rather than a row in `subject_links`, because a link is a loose "this
is related to that" and this is a statement with consequences on two
screens and a uniqueness rule behind it.

What the database enforces: the target row exists, the document making
the exception belongs to a client, and one client has at most one
answer per universal document. What it cannot say, and what the route
says instead, is that the target is a **universal** document and that
it is **ours**. Both are checked in `insteadOf()` in
`documents/routes.js`, and the refusal is one sentence rather than a
constraint name.

Where it shows:

- **The client's documentation.** Their own document carries a chip
  and the line "Instead of X". The universal row stays in Applies
  everywhere but is struck through, chipped "does not apply here", and
  links to their answer rather than to the guide. The row is there to
  say which standard they depart from, not to be followed. A universal
  guide sitting on their page looking like it applies is the 2am
  failure this product exists to prevent.
- **Their document.** A banner at the top naming and linking the
  universal one, and a Quick info row that says "nothing, this is
  their own subject" when there is no exception, because absent is not
  empty.
- **The universal document.** A banner naming every client that does
  it differently, with a link to each, so nobody edits "how we do
  backups" without being told it is not how four of them do backups.
  The Knowledge list carries the count before you open it.
- **Deleting a universal document** that clients stand in for is
  refused with a 409 naming them, rather than leaving their documents
  pointing at nothing.

Standards and processes are to work the same way. Not built.

---

# The visual refinement, 03/12/2026

Glyn supplied a design brief written against the original mock-up, and
it reversed two things he had asked for himself in the week before. He
settled both rather than letting the brief quietly undo them.

## Reading and writing are two different jobs

> "The document should be modular when editing but look professionally
> published when reading."

So the section card is gone from **reading**: no container, no border,
no shadow, no coloured bar across the top. Sections are separated by
32px of air with one hairline in the middle of it, which is what an
article does. Tinted containers survive only where they carry meaning:
the purpose callout, a warning, Quick info and Related articles.

In **writing** the blocks come back, because a thing you reorder and
delete has to have an edge you can grab. A 1px border, an 8px radius,
no permanent blue bar, no shadow, and the edge brightens on hover and
on focus.

The marker is a class on the block, not on the page. Site notes are
built from these same blocks with no document page around them, and a
rule hung off the page would have left that screen with no separation
between one section and the next.

## The width argument, settled

The 880px measure in the brief was the third attempt to put a cap back
on a document that has had one removed twice. Glyn:

> "Use a fluid, responsive document layout with content-specific width
> constraints rather than a fixed 880px document container ... Do not
> introduce a rigid 880px maximum width for the entire document."

So the workspace fills the width it is given. The banner spans all of
it, the rail included. The rail is 260px with a 32px gap. The cap is on
**paragraphs only**, at 80 characters, which is the brief's 75 to 85 and
the rule the rest of the application already follows. A table, a command
block or a screenshot under a capped paragraph still runs the full width
of the column, which is the thing a wrapper could never do and the
reason one is not there.

## Icons

Lucide, exclusively, on their 24 unit grid. Fetched once into
`public/lucide.js` rather than installed: there is no bundler, and the
content security policy is `default-src 'self'`, so a package would have
had to become a file in here anyway.

Four sizes: 18px in the application, 16px beside a fact, 24px at the
head of a section, 32px in the banner. The stroke is set per size, from
2.1 down to 1.75, because Lucide draws at stroke 2 on a 24 grid and a
16px icon off that grid comes out at a 1.33px line and looks thin beside
13px text.

## What came off

The banner carried eight facts; it now carries the title. The facts are
in a white row under it. Pills went from the metadata, the mode switch
(two underlined tabs now) and the tags. Uppercase micro-labels went to
sentence case, **inside the document only**: the same `.facts` list is
used on half the screens in this application and the brief was about
this one.

## Not changed

- Every absence still says it is absent. "No content added" and
  "Estimated duration not set" are shorter than what they replaced and
  mean the same thing. The brief asked for concise labels and said not
  to change the meaning, which is the same rule from the other side.
- The review verdict is still a badge. "Compact semantic badges only for
  meaningful statuses", and whether the documentation is still true is
  the most meaningful status on the page.
- A section the client never sees still carries an amber rule down its
  edge in both modes.
