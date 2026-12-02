-- Reviewing a document as an act somebody performs, not a date somebody
-- edits.
--
-- Glyn, 02/12/2026: "The review should be a button called review document
-- which should only be able to be reviewed by people with the role of
-- reviewers etc. It should pop up with approved or something like is this
-- still current and their note and then save. That should show in the
-- review logs. If not current then it would put into a re-write. Or maybe
-- it needs to be archvied with reason like obsolete. No longer our way
-- etc."
--
-- Until now `review_due` was a date on the document and anybody could push
-- it out by pressing a button. That records that somebody pressed a button.
-- It does not record that anybody read the thing, and it cannot answer the
-- question an auditor actually asks, which is who said this was still right
-- and when.
--
-- So a review is a row. It is never edited and never deleted, which is why
-- there is no version and no deleted_at: a review log you can rewrite is
-- not a review log. The document's own `review_due` is still a column,
-- because "when is this next due" is a thing we sort and filter on, but it
-- is now a consequence of the newest review rather than a field.
--
-- Three outcomes, because "not current" is two different facts:
--
--   current   Read it, still right. The clock starts again.
--   rewrite   Read it, it is wrong or out of date, and it still needs to
--             exist. The clock does NOT start again: it stays due, because
--             saying a document is wrong must not make it look attended to.
--   retire    Read it, it should not be here. Status goes to superseded and
--             a reason is required.
--
-- `document_version` records what was read. A document reviewed at version
-- 8 and edited to version 11 since has been reviewed, but not this.

CREATE TABLE document_reviews (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants (id),
  document_id      uuid NOT NULL REFERENCES documents (id),

  outcome          text NOT NULL,
  -- Only a retirement carries one, and then it is required. Free text is
  -- the note; this is the short answer we can count.
  reason           text,
  note             text,
  document_version integer,

  reviewed_by      uuid REFERENCES users (id),
  reviewed_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT document_reviews_outcome_check
    CHECK (outcome IN ('current', 'rewrite', 'retire')),
  CONSTRAINT document_reviews_reason_check
    CHECK (outcome <> 'retire' OR reason IS NOT NULL)
);

CREATE INDEX document_reviews_document_idx
  ON document_reviews (tenant_id, document_id, reviewed_at DESC);

CREATE INDEX document_reviews_recent_idx
  ON document_reviews (tenant_id, reviewed_at DESC);
