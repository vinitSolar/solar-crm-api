-- Update city name for pincode 382715 to Kadi
UPDATE cities
SET
    name = 'Kadi',
    updated_at = CURRENT_TIMESTAMP
WHERE pincode = 382715
  AND COALESCE(is_deleted, 0) = 0;

