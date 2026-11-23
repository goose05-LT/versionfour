-- A document can say which standard or process it supports.
--
-- Migration 025 listed the subjects that can carry a link and left
-- documents out, because at that moment the thing being built was knowledge
-- on a system. The client page has wanted this since it was built: a
-- document is filed by technology domain, which says roughly what it is
-- about, and that is not the same as saying which standard it is the
-- evidence for.
--
-- The constraint is replaced rather than widened in place, because that is
-- the only way Postgres offers. Nothing else changes.

ALTER TABLE subject_links
  DROP CONSTRAINT subject_links_subject_check;

ALTER TABLE subject_links
  ADD CONSTRAINT subject_links_subject_check
  CHECK (subject_type IN (
    'standard', 'plan_feature', 'system', 'document', 'process_template',
    'process_template_step', 'onboarding_template_step', 'client'
  ));
