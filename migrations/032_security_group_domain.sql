-- Which feature group is the Security one, said rather than guessed.
--
-- The client page is gaining a Security section, and it is a view of the
-- plan matrix rather than a second place to record the same facts. EDR,
-- security awareness training, ITDR, password management, email security
-- and DMARC are already plan features in the Security group, imported
-- from the Halo agreements.
--
-- The question is how the code knows which group that is. Matching the
-- literal name 'Security' works for Lindentech and breaks for anybody who
-- calls theirs something else, which is the thing this product keeps
-- trying not to do.
--
-- plan_feature_groups.domain_id already exists and points at
-- technology_domains, where 'security' is defined as "enforcement and
-- defence: MFA, Conditional Access, threat protection, email security,
-- awareness training and incident response". That is exactly the question.
-- It has simply never been filled in.
--
-- So this is a backfill, in the same spirit as 019: match on the name
-- ONCE, now, where it is unambiguous, and from then on the mapping is a
-- stored decision somebody can change rather than a rule in the code.
--
-- A tenant whose groups do not match by name gets nothing here, and the
-- Security section tells them so instead of showing a guess.

UPDATE plan_feature_groups g
   SET domain_id = d.id,
       version = g.version + 1,
       updated_at = now()
  FROM technology_domains d
 WHERE d.tenant_id = g.tenant_id
   AND d.deleted_at IS NULL
   AND g.deleted_at IS NULL
   AND g.domain_id IS NULL
   AND lower(btrim(g.name)) = lower(btrim(d.name));

COMMENT ON COLUMN plan_feature_groups.domain_id IS
  'Which technology domain this group of plan features belongs to. The client Security section reads the group mapped to the security domain, so a tenant that names its group something else maps it here rather than the code matching on a name.';
