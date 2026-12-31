-- Migration 069: Add web-only Schedule Calendar menu (`web = 1, mobile = 0`) and grant default role/user permissions
INSERT INTO menus (uid, name, code, route, icon, sort_order, is_active, web, mobile)
VALUES (gen_random_uuid()::varchar, 'Schedule Calendar', 'CALENDAR', '/calendar', 'CalendarRange', 18, 1, 1, 0)
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    route = EXCLUDED.route,
    icon = EXCLUDED.icon,
    sort_order = EXCLUDED.sort_order,
    is_active = 1,
    web = 1,
    mobile = 0,
    deleted_at = NULL,
    updated_at = CURRENT_TIMESTAMP;

-- Clean existing role permissions for CALENDAR if any, then insert fresh permissions
DELETE FROM role_menu_permissions rmp
USING menus m
WHERE rmp.menu_uid = m.uid
  AND UPPER(m.code) = 'CALENDAR';

INSERT INTO role_menu_permissions (tenant_uid, role_uid, menu_uid, can_view, can_create, can_edit, can_delete, can_setting)
SELECT
    r.tenant_uid,
    r.uid AS role_uid,
    m.uid AS menu_uid,
    CASE
        WHEN COALESCE(r.can_sale, 0) = 1
          OR COALESCE(r.can_site_survey, 0) = 1
          OR LOWER(TRIM(r.name)) IN ('master', 'franchise owner(admin)', 'sales executive', 'survey engineer', 'backoffice')
        THEN 1
        ELSE 0
    END AS can_view,
    CASE
        WHEN COALESCE(r.can_sale, 0) = 1
          OR COALESCE(r.can_site_survey, 0) = 1
          OR LOWER(TRIM(r.name)) IN ('master', 'franchise owner(admin)', 'sales executive', 'survey engineer', 'backoffice')
        THEN 1
        ELSE 0
    END AS can_create,
    CASE
        WHEN COALESCE(r.can_sale, 0) = 1
          OR COALESCE(r.can_site_survey, 0) = 1
          OR LOWER(TRIM(r.name)) IN ('master', 'franchise owner(admin)', 'sales executive', 'survey engineer', 'backoffice')
        THEN 1
        ELSE 0
    END AS can_edit,
    CASE
        WHEN LOWER(TRIM(r.name)) IN ('master', 'franchise owner(admin)') THEN 1
        ELSE 0
    END AS can_delete,
    0 AS can_setting
FROM roles r
CROSS JOIN menus m
WHERE UPPER(m.code) = 'CALENDAR'
  AND r.is_deleted = 0;

-- Ensure owner accounts (e.g. admin@sunselect.com) also have CALENDAR in user_menu_permissions if they use user-level rows
INSERT INTO user_menu_permissions (tenant_uid, user_uid, menu_uid, can_view, can_create, can_edit, can_delete, can_setting)
SELECT
    u.tenant_uid,
    u.uid AS user_uid,
    m.uid AS menu_uid,
    1 AS can_view,
    1 AS can_create,
    1 AS can_edit,
    1 AS can_delete,
    0 AS can_setting
FROM users u
CROSS JOIN menus m
WHERE UPPER(m.code) = 'CALENDAR'
  AND u.is_deleted = 0
  AND COALESCE(u.is_owner, 0) = 1
  AND NOT EXISTS (
      SELECT 1
      FROM user_menu_permissions ump
      WHERE ump.user_uid = u.uid
        AND ump.menu_uid = m.uid
  );
