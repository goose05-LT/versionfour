-- Phase 5. Which plan groups an inclusion appears on.
--
-- Until now a row showed on a matrix if any plan shown had decided about it.
-- That is a guess dressed as a rule, and it gets two things wrong:
--
--   Security awareness training was never on a legacy plan. It should not be
--   a line on the legacy matrix at all, not even as a row of crosses, because
--   a cross says "we considered this and said no" and nobody ever did.
--
--   Emergency site visits belongs on both. Deriving that from the cells means
--   it appears on a matrix the moment somebody fills in one cell, which is
--   the wrong way round: where a row belongs is a decision, and it comes
--   before the answers.
--
-- So it is stored. An inclusion names the plan groups it appears on, and it
-- can name more than one.

CREATE TABLE plan_feature_scope (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  feature_id    uuid NOT NULL REFERENCES plan_features (id),
  plan_group_id uuid NOT NULL REFERENCES plan_groups (id),

  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX plan_feature_scope_one
  ON plan_feature_scope (feature_id, plan_group_id)
  WHERE deleted_at IS NULL;

CREATE INDEX plan_feature_scope_group_idx
  ON plan_feature_scope (plan_group_id)
  WHERE deleted_at IS NULL;

-- Backfill from where each inclusion already has answers, which is the best
-- evidence there is for where somebody meant it to appear.
--
-- An inclusion with no answers anywhere gets no rows here, and no rows means
-- nobody has said where it belongs, so it shows on every matrix until
-- somebody does. That is deliberate: a new inclusion stays visible long
-- enough to be filed, rather than disappearing into a group nobody picked.
INSERT INTO plan_feature_scope (tenant_id, feature_id, plan_group_id)
SELECT DISTINCT v.tenant_id, v.feature_id, p.plan_group_id
  FROM plan_feature_values v
  JOIN plans p ON p.id = v.plan_id
 WHERE v.deleted_at IS NULL
   AND p.deleted_at IS NULL
   AND p.plan_group_id IS NOT NULL;
