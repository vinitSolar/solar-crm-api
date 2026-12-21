-- =============================================
-- Migration: 068_add_status_history_to_leads.sql
-- Description: Adds status_history JSONB column to leads and a trigger
--              to automatically record every status_uid change with timestamps
--              and actor UID so archived leads can be restored to their last status.
-- =============================================

ALTER TABLE leads
ADD COLUMN IF NOT EXISTS status_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill existing leads that have no status_history yet
UPDATE leads
SET status_history = jsonb_build_array(
    jsonb_build_object(
        'fromStatusUid', NULL,
        'toStatusUid', status_uid,
        'updatedAt', to_char(COALESCE(updated_at, created_at, CURRENT_TIMESTAMP) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updatedBy', COALESCE(updated_by, created_by)
    )
)
WHERE status_uid IS NOT NULL
  AND (status_history IS NULL OR jsonb_array_length(status_history) = 0);

CREATE OR REPLACE FUNCTION fn_track_lead_status_history()
RETURNS TRIGGER AS $$
DECLARE
    v_entry JSONB;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status_uid IS NOT NULL AND (NEW.status_history IS NULL OR jsonb_array_length(NEW.status_history) = 0) THEN
            v_entry := jsonb_build_object(
                'fromStatusUid', NULL,
                'toStatusUid', NEW.status_uid,
                'updatedAt', to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'updatedBy', COALESCE(NEW.updated_by, NEW.created_by)
            );
            NEW.status_history := jsonb_build_array(v_entry);
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.status_uid IS DISTINCT FROM OLD.status_uid AND NEW.status_uid IS NOT NULL THEN
            v_entry := jsonb_build_object(
                'fromStatusUid', OLD.status_uid,
                'toStatusUid', NEW.status_uid,
                'updatedAt', to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'updatedBy', COALESCE(NEW.updated_by, OLD.updated_by, OLD.created_by)
            );
            NEW.status_history := COALESCE(OLD.status_history, '[]'::jsonb) || jsonb_build_array(v_entry);
        END IF;
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_track_lead_status_history ON leads;

CREATE TRIGGER trg_track_lead_status_history
BEFORE INSERT OR UPDATE OF status_uid ON leads
FOR EACH ROW
EXECUTE FUNCTION fn_track_lead_status_history();
