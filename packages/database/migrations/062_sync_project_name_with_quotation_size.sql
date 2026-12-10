-- Sync existing project_name system sizes with their linked quotation system_size
UPDATE projects p
SET project_name = regexp_replace(
        p.project_name,
        ' - [0-9]+(\.[0-9]+)?kW - ' || p.project_number || '$',
        ' - ' || (q.system_size::double precision)::text || 'kW - ' || p.project_number
    ),
    updated_at = CURRENT_TIMESTAMP
FROM quotations q
WHERE p.quotation_uid = q.uid::uuid
  AND p.is_deleted = 0
  AND q.is_deleted = 0
  AND q.system_size IS NOT NULL
  AND q.system_size > 0
  AND p.project_name ~ (' - [0-9]+(\.[0-9]+)?kW - ' || p.project_number || '$')
  AND p.project_name IS DISTINCT FROM regexp_replace(
        p.project_name,
        ' - [0-9]+(\.[0-9]+)?kW - ' || p.project_number || '$',
        ' - ' || (q.system_size::double precision)::text || 'kW - ' || p.project_number
    );
