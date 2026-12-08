-- Add missing pincode 382715 using existing Mahesana district/city data
SELECT setval(
    pg_get_serial_sequence('cities', 'id'),
    COALESCE((SELECT MAX(id) FROM cities), 0) + 1,
    false
);

INSERT INTO cities (
    code,
    state_uid,
    district_uid,
    name,
    local_body_type,
    pincode,
    block,
    branch_type,
    region
)
SELECT
    (SELECT COALESCE(MAX(code), 0) + 1 FROM cities),
    src.state_uid,
    src.district_uid,
    src.name,
    src.local_body_type,
    382715,
    src.block,
    src.branch_type,
    src.region
FROM (
    SELECT * FROM (
        SELECT
            0 AS priority,
            c.state_uid,
            c.district_uid,
            c.name,
            c.local_body_type,
            c.block,
            c.branch_type,
            c.region
        FROM cities c
        INNER JOIN districts d ON c.district_uid = d.uid
        WHERE LOWER(d.name) IN ('mahesana', 'mehsana')
          AND COALESCE(c.is_deleted, 0) = 0
        ORDER BY
            CASE WHEN LOWER(c.name) IN ('mahesana', 'mehsana') THEN 0 ELSE 1 END ASC,
            CASE
                WHEN c.branch_type = 'Head Post Office' THEN 1
                WHEN c.branch_type = 'Sub Post Office' THEN 2
                ELSE 3
            END ASC,
            c.id ASC
        LIMIT 1
    ) city_src
    UNION ALL
    SELECT
        1 AS priority,
        d.state_uid,
        d.uid AS district_uid,
        d.name,
        NULL::VARCHAR(100) AS local_body_type,
        d.name AS block,
        'Sub Post Office'::VARCHAR(255) AS branch_type,
        NULL::VARCHAR(255) AS region
    FROM districts d
    WHERE LOWER(d.name) IN ('mahesana', 'mehsana')
    ORDER BY priority ASC
    LIMIT 1
) AS src
WHERE NOT EXISTS (
    SELECT 1 FROM cities WHERE pincode = 382715 AND COALESCE(is_deleted, 0) = 0
);

