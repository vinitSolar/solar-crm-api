-- Migration 061: Keep only the 9 required master_document_types and soft-delete all others.
-- Required list:
--   Geo Tag Site Photo, Electricity Bill, Aadhar Card, Bank Cancelled Check,
--   Pan Card (optional), Application Acknowledgement, E-token,
--   Feasibility Letter, Net Metering Agreement

-- 1. Normalize 'Cancelled Cheque' / 'Bank Cancelled Cheque' -> 'Bank Cancelled Check'
UPDATE master_document_types
SET name = 'Bank Cancelled Check',
    is_deleted = 0,
    is_active = 1,
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(name) IN ('cancelled cheque', 'bank cancelled cheque')
  AND NOT EXISTS (
      SELECT 1 FROM master_document_types existing
      WHERE LOWER(existing.name) = 'bank cancelled check'
        AND existing.tenant_uid IS NOT DISTINCT FROM master_document_types.tenant_uid
  );

-- 2. Normalize 'PAN Card' -> 'Pan Card' (optional)
UPDATE master_document_types
SET is_required = 0,
    is_deleted = 0,
    is_active = 1,
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(name) = 'pan card';

-- 3. Ensure all 9 required system document types are active
UPDATE master_document_types
SET is_deleted = 0,
    is_active = 1,
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(name) IN (
    'geo tag site photo',
    'electricity bill',
    'aadhar card',
    'aadhaar card',
    'bank cancelled check',
    'pan card',
    'application acknowledgement',
    'e-token',
    'feasibility letter',
    'net metering agreement'
);

-- 4. Soft-delete and deactivate all other document types
UPDATE master_document_types
SET is_deleted = 1,
    is_active = 0,
    updated_at = CURRENT_TIMESTAMP
WHERE LOWER(name) NOT IN (
    'geo tag site photo',
    'electricity bill',
    'aadhar card',
    'aadhaar card',
    'bank cancelled check',
    'pan card',
    'application acknowledgement',
    'e-token',
    'feasibility letter',
    'net metering agreement'
)
  AND is_deleted = 0;
