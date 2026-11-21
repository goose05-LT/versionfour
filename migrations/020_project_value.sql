-- Phase 5. Project: out of scope, and quoted.
--
-- Lindentech's own Cyber-First Plan Guide already has the vocabulary. Its
-- section on changes and projects reads:
--
--   Service request         Access to a mailbox      Included, or PAYG on Core
--   Change request          A new workstation        Time and materials
--   BAU project             Microsoft 365 migration  Formal quote
--   Infrastructure project  A new server             Formal quote with a scope of work
--
-- and the "what is not included" section says projects, office moves and
-- migrations are quoted separately. So the word is **project**, and it is
-- Lindentech's word rather than one invented here.
--
-- It is not the same as Quoted, and the matrix needs both:
--
--   Quoted   We will do it. The price is quoted per instance. Inside the
--            service, which is how the guide prices service requests on
--            MSP Complete.
--   Project  Not business as usual. Outside the plan, scoped and quoted as
--            a project, with a statement of work for an infrastructure one.
--
-- A technician reading Project in a cell knows not to just do it.

ALTER TABLE plan_feature_values
  DROP CONSTRAINT plan_feature_values_included_check;

ALTER TABLE plan_feature_values
  ADD CONSTRAINT plan_feature_values_included_check
  CHECK (included IN ('yes', 'no', 'optional', 'addon', 'payg', 'quoted', 'project'));

ALTER TABLE client_inclusions
  DROP CONSTRAINT client_inclusions_included_check;

ALTER TABLE client_inclusions
  ADD CONSTRAINT client_inclusions_included_check
  CHECK (included IN ('yes', 'no', 'optional', 'addon', 'payg', 'quoted', 'project'));
