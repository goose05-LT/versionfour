-- Phase 2, second pass. Customer type as a filterable column.
--
-- docs/HALO_CLIENTS.md said customertype was 0 on everything sampled and not
-- to rely on it. A sweep of all 1,501 on 19/11/2026 found 25 distinct values,
-- and Halo's lookup table 33 gives them names: Managed Services - Premium,
-- Managed Services - Standard, Managed Client - Essential Support and so on.
-- It is the most useful second filter after the top level, so it earns a
-- header column rather than a place in body.

ALTER TABLE clients ADD COLUMN customer_type integer;
ALTER TABLE clients ADD COLUMN customer_type_name text;

CREATE INDEX clients_customer_type_idx
  ON clients (tenant_id, customer_type)
  WHERE deleted_at IS NULL AND customer_type IS NOT NULL;
