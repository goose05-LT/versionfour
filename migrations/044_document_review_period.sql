-- How often a document is read again.
--
-- Glyn, 27/11/2026: "Review dates should be set to be 12 month on last
-- review. Now, we should be able to set that in the backend or override
-- at document level."
--
-- The tenant-wide period lives in settings under 'document_review',
-- because it is one small number and settings already exists for exactly
-- that. The override is a column here: null means use the tenant period,
-- which is a different fact from "twelve months, chosen deliberately",
-- and the two must not render the same.

ALTER TABLE documents ADD COLUMN review_months integer;
