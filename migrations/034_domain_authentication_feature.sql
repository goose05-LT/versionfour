-- A plan feature for what EasyDMARC reports, because none of the
-- seventeen already in the Security group is it.
--
-- The closest was Email Security, and mapping EasyDMARC there would
-- have been wrong. Email Security in the Halo agreements means inbound
-- protection: Defender for Office 365, Huntress Managed Email Security,
-- the things that stop a bad message arriving. EasyDMARC is outbound
-- domain authentication: SPF, DKIM and DMARC, the things that stop
-- somebody sending as the client. Different services, bought from
-- different vendors, stopping different attacks.
--
-- One feature answering both is the name matching mistake that 032 and
-- feature_sources exist to avoid, one level up. Glyn, 25/11/2026.
--
-- This adds the feature and says NOTHING about who gets it. Which plans
-- include domain authentication is a commercial decision, and inventing
-- one here would put a number on a client's page that nobody at
-- Lindentech had agreed. Every client's Security section therefore
-- gains one more undecided row until somebody says, which is the
-- honest state and not a gap in this migration.

INSERT INTO plan_features (tenant_id, group_id, key, name, description, position)
SELECT g.tenant_id,
       g.id,
       'domain-authentication',
       'Domain Authentication (DMARC)',
       'SPF, DKIM and DMARC on the client''s sending domains, so nobody else can send as them. Managed in EasyDMARC. This is outbound: it is not the same service as Email Security, which is about what arrives.',
       -- Email Security sits at 30 and Identity & Access Security at 40,
       -- so this lands between them. The two rows about email read
       -- better next to each other than this one does at the bottom.
       35
  FROM plan_feature_groups g
  JOIN technology_domains d
    ON d.id = g.domain_id
   AND d.tenant_id = g.tenant_id
   AND d.deleted_at IS NULL
 WHERE g.deleted_at IS NULL
   AND d.key = 'security'
   -- Which group is the security one is read from the mapped domain,
   -- never from a group called 'Security'. Same rule as 032.
   AND NOT EXISTS (
     SELECT 1 FROM plan_features f
      WHERE f.tenant_id = g.tenant_id
        AND f.key = 'domain-authentication'
        AND f.deleted_at IS NULL
   );

-- A tenant with no group mapped to the security domain gets nothing
-- here, and the Security section already says so rather than guessing.
-- The feature can be added by hand on the Plans screen afterwards.
--
-- The key is spelled out rather than generated. Every feature that came
-- from the Halo agreements carries a random four character suffix from
-- the importer, which is right for a name somebody typed into a
-- contract and wrong for a row that code will want to find again.
