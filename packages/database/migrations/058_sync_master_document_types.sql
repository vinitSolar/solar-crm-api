-- Migration 058: Sync master_document_types (rename Bank Cancelled Cheque -> Cancelled Cheque,
-- make PAN Card optional, and ensure Geo Tag Site Photo, Application Acknowledgement,
-- E-token, Feasibility Letter, and Net Metering Agreement exist).

-- 1. Rename 'Bank Cancelled Cheque' -> 'Cancelled Cheque' when 'Cancelled Cheque' does not already exist
UPDATE master_document_types
SET name = 'Cancelled Cheque',
    description = 'Cancelled cheque for bank verification',
    applicable_modules = '{"finance","subsidy_tracker"}',
    is_deleted = 0,
    is_active = 1,
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(name) = 'bank cancelled cheque'
  AND is_system = 1
  AND tenant_uid IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM master_document_types existing
      WHERE LOWER(existing.name) = 'cancelled cheque'
        AND existing.is_system = 1
        AND existing.tenant_uid IS NULL
  );

-- 2. Make PAN Card optional
UPDATE master_document_types
SET is_required = 0,
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(name) = 'pan card'
  AND is_system = 1
  AND tenant_uid IS NULL;

-- 3. Ensure required/missing system document types exist and are active
WITH desired_docs AS (
    SELECT * FROM (VALUES
        ('Geo Tag Site Photo', 5, 'Geo-tagged photos of the installation site', 'jpg,jpeg,png,webp', 1, 1, '{"site_survey","project"}', 5, 1),
        ('Cancelled Cheque', 3, 'Cancelled cheque for bank verification', 'pdf,jpg,jpeg,png', 0, 1, '{"finance","subsidy_tracker"}', 11, 1),
        ('Application Acknowledgement', 5, 'DISCOM / solar portal application acknowledgement receipt', 'pdf,jpg,jpeg,png', 0, 0, '{"site_survey","project","subsidy_tracker","discom"}', 13, 1),
        ('E-token', 5, 'DISCOM / portal e-token document', 'pdf,jpg,jpeg,png', 0, 0, '{"site_survey","project","subsidy_tracker","discom"}', 14, 1),
        ('Feasibility Letter', 5, 'DISCOM technical feasibility approval letter', 'pdf,jpg,jpeg,png', 0, 0, '{"site_survey","project","subsidy_tracker","discom"}', 15, 1),
        ('Net Metering Agreement', 5, 'Signed net metering agreement with DISCOM', 'pdf,jpg,jpeg,png', 0, 0, '{"site_survey","project","subsidy_tracker","discom"}', 16, 1)
    ) AS v(name, category, description, allowed_extensions, allow_multiple, is_required, applicable_modules, sort_order, is_common_for_all_modules)
),
reactivated AS (
    UPDATE master_document_types m
    SET is_deleted = 0,
        is_active = 1,
        updated_at = CURRENT_TIMESTAMP
    FROM desired_docs d
    WHERE LOWER(m.name) = LOWER(d.name)
      AND m.is_system = 1
      AND m.tenant_uid IS NULL
    RETURNING LOWER(m.name) AS lower_name
)
INSERT INTO master_document_types (
    uid, tenant_uid, name, category, description,
    allowed_extensions, allow_multiple, is_required,
    applicable_modules, sort_order, is_system, is_common_for_all_modules
)
SELECT
    gen_random_uuid(), NULL, d.name, d.category, d.description,
    d.allowed_extensions, d.allow_multiple, d.is_required,
    d.applicable_modules::text[], d.sort_order, 1, d.is_common_for_all_modules
FROM desired_docs d
WHERE LOWER(d.name) NOT IN (SELECT lower_name FROM reactivated);
