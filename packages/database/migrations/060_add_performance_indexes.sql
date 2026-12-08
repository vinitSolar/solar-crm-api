CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Notes: speed up LATERAL latest-note lookups per tenant & module
CREATE INDEX IF NOT EXISTS idx_notes_tenant_module_uid_created
    ON notes (tenant_uid, module, module_uid, is_deleted, created_at DESC) INCLUDE (note);

-- Leads relations
CREATE INDEX IF NOT EXISTS idx_quotations_lead_uid_created
    ON quotations (lead_uid, is_deleted, created_at DESC) INCLUDE (system_size);

CREATE INDEX IF NOT EXISTS idx_follow_ups_lead_uid_deleted
    ON follow_ups (lead_uid, is_deleted);

CREATE INDEX IF NOT EXISTS idx_follow_ups_assigned_active
    ON follow_ups (tenant_uid, assigned_to, is_active, is_deleted, follow_up_date);

CREATE INDEX IF NOT EXISTS idx_site_surveys_lead_status
    ON site_surveys (lead_uid, is_deleted, status);

CREATE INDEX IF NOT EXISTS idx_site_surveys_tenant_created
    ON site_surveys (tenant_uid, is_deleted, created_at DESC);

-- Projects
CREATE INDEX IF NOT EXISTS idx_projects_tenant_deleted_created
    ON projects (tenant_uid, is_deleted, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_projects_manager_uid
    ON projects (project_manager_uid) WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_projects_status_uid
    ON projects (project_status_uid);

-- Case-insensitive auth/permission lookups
CREATE INDEX IF NOT EXISTS idx_users_lower_email
    ON users (LOWER(email)) WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_menus_lower_code
    ON menus (LOWER(code)) WHERE is_active = 1;
