-- The thing a client is joined to in EasyDMARC is a domain group, not
-- an organisation.
--
-- 035 was written on the assumption that EasyDMARC works like
-- Huntress, where an organisation is a client. It does not.
-- Lindentech's account holds two organisations, both called
-- Lindentech, and every client's domains sit underneath them in a
-- domain group named after the client: BOURKES holds bourkes.com.au,
-- CORE LITHIUM holds coreexploration.com.au.
--
-- That last one is also why matching on domain names alone would not
-- have worked. Nothing about coreexploration.com.au says Core Lithium.
--
-- So the columns are renamed to say what they now hold. A column
-- called org_id holding a domain group id is the kind of small lie
-- that costs somebody an hour in six months.
--
-- Renaming rather than adding, because nothing has ever been written
-- to this table: 035 went out this afternoon and the sync has not run.

ALTER TABLE domain_authentication RENAME COLUMN org_id TO external_id;
ALTER TABLE domain_authentication RENAME COLUMN org_name TO external_name;

COMMENT ON COLUMN domain_authentication.external_id IS
  'The EasyDMARC domain group this reading is about, denormalised from client_links so an old reading still names where it came from after the link is changed.';

COMMENT ON COLUMN domain_authentication.external_name IS
  'What EasyDMARC called that domain group when it was read. A renamed group shows as renamed rather than silently becoming a different thing.';
