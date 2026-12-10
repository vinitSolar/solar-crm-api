-- Migration 065: Add notify_with_whatsapp to leads table (default 0)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS notify_with_whatsapp SMALLINT DEFAULT 0;
