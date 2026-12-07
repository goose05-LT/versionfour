-- Somewhere to put what no system knows.
--
-- Glyn, 07/12/2026: "There is not much you can add manually in terms of
-- evidence, information etc. Where we want is it for it to come from
-- plans etc in terms of yeah they have this they should have it. But
-- there will be something we might add thats outside a plan or
-- integration for documentation purposes ... The overall goal is to make
-- this platform auto collect as much via plans, mappings, integrations
-- and assessments, but, need to still have places to add."
--
-- So the rule for every column below: it is here only because no plan,
-- mapping, integration or standard can answer it. Anything that can be
-- collected stays collected, and the screen says which system said so.
--
-- Four things the section could not hold, each one asked constantly:
--
--   what they actually use   The plan says "Endpoint Protection". The
--                            technician at 2am needs "Huntress and
--                            Defender", and the console address.
--   who runs it              Us, them, or their own IT person. Every row
--                            read as ours, which is wrong often enough
--                            to matter and dangerous when it is.
--   how much it covers       "47 of 52, the POS terminals are excluded."
--                            An integration gives a number; only a person
--                            can say why the gap is there.
--   whether we told them     The difference between "they have no PAM"
--                            and "they have no PAM, we raised it on 14
--                            November and they declined" is the
--                            difference between negligence and a
--                            documented risk acceptance. Nothing in here
--                            could record the second one.

-- --- on the item: Lindentech's shape, the same on every client ------------

ALTER TABLE security_items
  -- The standard this item is evidence for. The why and the how to
  -- assess live on the standard and are read from it, rather than being
  -- typed again here where the two would drift. Null is the ordinary
  -- case today: 31 standards exist and 2 of them are security ones.
  ADD COLUMN standard_id uuid REFERENCES standards (id),
  -- What we normally use for this control. Not what this client uses:
  -- that is on the evidence, and a client differing from the house
  -- answer is a fact worth seeing rather than one worth hiding.
  ADD COLUMN default_system_id uuid REFERENCES systems (id);

CREATE INDEX security_items_standard
  ON security_items (standard_id)
  WHERE deleted_at IS NULL;

-- --- on the evidence: the only part about one client ----------------------

ALTER TABLE security_evidence
  -- What they actually run, as a record rather than as a string, so the
  -- console address comes with it and does not go stale separately.
  ADD COLUMN system_id uuid REFERENCES systems (id),
  -- And for everything that is not in our systems list, which is most of
  -- what a client brought with them. "Sophos Central, their own licence."
  ADD COLUMN product_note text,

  -- Who actually operates it. Null is not "us": it is nobody having
  -- said, and the screen says that rather than assuming the generous
  -- answer about ourselves.
  ADD COLUMN responsibility text,
  ADD COLUMN responsible_note text,

  -- A sentence, not a pair of numbers. Where an integration counts the
  -- machines it counts them and says so; what it can never say is which
  -- five are missing and why.
  ADD COLUMN coverage text,

  -- Only meaningful when it is not in place.
  ADD COLUMN why_not text,
  ADD COLUMN raised_on date,
  ADD COLUMN raised_by uuid REFERENCES users (id),
  ADD COLUMN client_response text,
  ADD COLUMN client_response_on date,
  ADD COLUMN client_response_note text,

  ADD CONSTRAINT security_evidence_responsibility CHECK (
    responsibility IS NULL
    OR responsibility IN ('us', 'client', 'third_party', 'shared')
  ),

  ADD CONSTRAINT security_evidence_response CHECK (
    client_response IS NULL
    OR client_response IN ('considering', 'declined', 'accepted')
  ),

  -- A client cannot have answered something nobody put to them. This is
  -- the one rule in the block worth enforcing in the database: a
  -- recorded "they declined" with no date of us raising it is exactly
  -- the record that is useless the day somebody needs it.
  ADD CONSTRAINT security_evidence_response_was_raised CHECK (
    client_response IS NULL OR raised_on IS NOT NULL
  );

CREATE INDEX security_evidence_system
  ON security_evidence (system_id)
  WHERE deleted_at IS NULL;
