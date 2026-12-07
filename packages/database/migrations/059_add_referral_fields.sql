-- Add is_referral flag to lead_sources and referred_by to leads (PostgreSQL)
ALTER TABLE lead_sources
  ADD COLUMN IF NOT EXISTS is_referral SMALLINT NOT NULL DEFAULT 0;

UPDATE lead_sources
  SET is_referral = 1
  WHERE LOWER(TRIM(name)) = 'referral';

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS referred_by VARCHAR(255) NULL;
