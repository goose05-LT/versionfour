-- Phase 5. What an inclusion actually means.
--
-- A tick in the grid answers "do they get it". It does not answer the
-- question that follows, which is the one that causes the argument:
--
--   Emergency site visits. Included: a P1 or P2 we cannot resolve remotely
--   and we come to site. Out of scope: recurring scheduled visits, and
--   coming to site to move desks.
--
-- Both halves matter, and the second one matters more, because an exclusion
-- nobody wrote down is a conversation somebody has to have at the worst
-- possible moment.
--
-- Header columns for what you filter and sort on, a JSONB body for the rich
-- content, which is the house rule and is why this is one migration rather
-- than one per section somebody thinks of later.
--
--   body = {
--     "sections": [
--       { "key": "included",     "title": "What's included",
--         "intro": "...", "points": ["...", "..."] },
--       { "key": "out-of-scope", "title": "Out of scope",
--         "intro": null,  "points": ["...", "..."] }
--     ]
--   }
--
-- Points are plain text, never markup. Nothing stored here is rendered as
-- HTML, so there is nothing to sanitise and no stored XSS in a product whose
-- whole job is holding the map of every client's infrastructure.

ALTER TABLE plan_features
  ADD COLUMN body jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Bands get the same editing a plan has, which they did not before: they
-- could be created from inside the inclusion dialog and never touched again.
ALTER TABLE plan_feature_groups
  ADD COLUMN description text;
