-- Migration: 063_franchise_lead_number_prefix.sql
-- Sets Head Office tenant code to 'SS' and enforces unique lead_number values.

UPDATE tenants
SET code = 'SS',
    updated_at = CURRENT_TIMESTAMP
WHERE type = 0
  AND is_deleted = 0
  AND code <> 'SS';

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_lead_number_unique
ON leads(lead_number)
WHERE lead_number IS NOT NULL AND lead_number <> '';
