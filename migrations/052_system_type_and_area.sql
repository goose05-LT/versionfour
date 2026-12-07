-- What kind of thing a system is, and whose area it is.
--
-- Glyn, 07/12/2026: "systems in admin need to be sorted alphabetically.
-- Also grouped into type or the ability to filter by type or area."
--
-- Fourteen systems in one flat list ordered by a position number nobody
-- set deliberately. Two questions were being asked of that list and it
-- could answer neither: what have we got for networking, and what does
-- Accounts actually use.
--
-- Two columns rather than one, because they are two different questions.
-- Type is what the tool is: a PSA, an RMM, a firewall controller. Area is
-- which part of Lindentech it belongs to.
--
-- Area is a team rather than a technology domain. Glyn, 07/12/2026: "area
-- needs to be other, as admin teams could use our quoting platform system
-- and that isnt really a tech domain. So think holistically." The teams
-- list is already that holistic list, it is already maintained in Admin,
-- and the house already says a team is the thing that answers whose area
-- this is. A technology domain would have filed Quotory under nothing.
--
-- Both nullable, and deliberately so. Nobody has classified the existing
-- fourteen, and a default would be this migration making that claim on
-- their behalf. Absent is not empty: the screen says "not said" rather
-- than filing everything under Other.
--
-- ON DELETE SET NULL is not needed on team_id: a team with anything
-- pointing at it cannot be deleted, and deleteTeam counts clients and
-- responsibilities. Systems are not in that count, so the reference is
-- plain and a team that is soft deleted leaves the system pointing at a
-- row the join filters out, which reads as "not said" and is honest.

ALTER TABLE systems ADD COLUMN category text;
ALTER TABLE systems ADD COLUMN team_id uuid REFERENCES teams (id);

-- The vocabulary lives in src/domain/systemTypes.js as well, because the
-- screen needs the labels and the order. This constraint is the half that
-- cannot be bypassed by a request that skips the service.
ALTER TABLE systems ADD CONSTRAINT systems_category_check CHECK (
  category IS NULL OR category IN (
    'psa', 'rmm', 'identity', 'endpoint', 'security', 'network',
    'backup', 'collaboration', 'comms', 'finance', 'sales',
    'documentation', 'automation', 'other'
  )
);

CREATE INDEX systems_team_idx ON systems (team_id) WHERE deleted_at IS NULL;
