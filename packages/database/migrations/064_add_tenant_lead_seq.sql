-- Migration: 064_add_tenant_lead_seq.sql
-- Adds an O(1) per-tenant lead sequence counter on tenants and backfills it from existing leads.

ALTER TABLE tenants
ADD COLUMN IF NOT EXISTS lead_seq BIGINT NOT NULL DEFAULT 0;

UPDATE tenants t
SET lead_seq = COALESCE(sub.max_seq, 0)
FROM (
  SELECT
    t2.uid,
    MAX((SUBSTRING(l.lead_number FROM '([0-9]+)$'))::BIGINT) AS max_seq
  FROM tenants t2
  LEFT JOIN leads l
    ON l.tenant_uid = t2.uid
    AND l.lead_number ~ ('^' || UPPER(TRIM(t2.code)) || 'L[0-9]+$')
  GROUP BY t2.uid
) sub
WHERE t.uid = sub.uid
  AND COALESCE(t.lead_seq, 0) < COALESCE(sub.max_seq, 0);
