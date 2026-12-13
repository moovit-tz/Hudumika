-- Gulax suppliers ▸ CRM. A supplier's CRM notes (crm_activities) and follow-up tasks (crm_tasks)
-- hang off the supplier itself, the same polymorphic subject_type/subject_id pair leads, deals and
-- customers use. Additive only: the existing subject types keep working unchanged.
--
-- The supplier's people are CRM contacts tied to the supplier's ORGANIZATION party through
-- party_affiliations (migration 504), and "this supplier is also our customer" is the existing
-- SAME_ORGANIZATION party_relationships link (PartyService.linkOrganizations). Neither needs a
-- schema change. Supplier categories live in the existing suppliers.category VARCHAR(50).

ALTER TABLE crm_activities DROP CONSTRAINT IF EXISTS crm_activities_subject_type_check;
ALTER TABLE crm_activities ADD CONSTRAINT crm_activities_subject_type_check
  CHECK (subject_type IN ('lead', 'deal', 'customer', 'supplier'));

ALTER TABLE crm_tasks DROP CONSTRAINT IF EXISTS crm_tasks_subject_type_check;
ALTER TABLE crm_tasks ADD CONSTRAINT crm_tasks_subject_type_check
  CHECK (subject_type IN ('deal', 'lead', 'supplier'));

CREATE INDEX IF NOT EXISTS idx_party_affiliations_org ON party_affiliations(tenant_id, organization_party_id) WHERE status = 'ACTIVE';
