-- Two columns headed "Status", side by side, on the certificates list.
--
-- Found on 08/12/2026, the moment Certificates became a section of its
-- own and the type's own fields started drawing as columns. One of them
-- was the certificate's state at the supplier, ACTIVE. The other was the
-- asset record's lifecycle, active. Same word, different facts, and the
-- only thing telling them apart was the case of the letters.
--
-- The field's own help text already said what it is: "what the supplier
-- calls the state of this certificate". So the label was simply wrong,
-- and it is the label that changes.
--
-- Only where it is still the seeded default. A label an administrator
-- has already chosen is theirs, and a migration that overwrites somebody
-- else's wording is a migration nobody trusts again.
UPDATE asset_type_fields
   SET label = 'Supplier status', updated_at = now()
 WHERE key = 'certificate_status'
   AND label = 'Status'
   AND deleted_at IS NULL;
