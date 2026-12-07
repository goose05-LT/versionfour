-- The other half of RACI.
--
-- Migration 021 built the table with two kinds, accountable and
-- responsible, because those were the two the screens needed. They are the
-- two that carry a rule: exactly one accountable, several responsible.
-- Consulted and informed carry no such rule, which is why they could wait
-- and why they cost nothing to add now.
--
--   Responsible   does the work
--   Accountable   answers for it, and there is exactly one
--   Consulted     is asked before it happens, two way
--   Informed      is told after it happens, one way
--
-- The distinction between the last two is the whole reason to write them
-- down. "Consulted" is a conversation somebody has to make time for, and
-- an MSP that marks six teams consulted on a routine change has described
-- a meeting nobody will hold. "Informed" costs an email.
--
-- No new table and no new index. The one unique index that matters,
-- responsibilities_one_accountable, is already qualified on
-- kind = 'accountable', so it keeps meaning what it meant. The per team,
-- per role and per user indexes already carry kind in the key, so the same
-- team can be consulted on a thing it is also responsible for, which is
-- a real and common answer rather than a duplicate.

ALTER TABLE responsibilities
  DROP CONSTRAINT responsibilities_kind_check;

ALTER TABLE responsibilities
  ADD CONSTRAINT responsibilities_kind_check
  CHECK (kind IN ('responsible', 'accountable', 'consulted', 'informed'));
