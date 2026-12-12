-- Migration 067: Add web and mobile visibility columns (0/1) to menus table

ALTER TABLE menus
    ADD COLUMN IF NOT EXISTS web SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS mobile SMALLINT NOT NULL DEFAULT 0;

-- Set web = 1 for menus currently visible in the Web sidebar
UPDATE menus
SET web = 1
WHERE UPPER(code) IN (
    'DASHBOARD',
    'LEADS',
    'FOLLOW_UPS',
    'SURVEYS',
    'PROJECTS',
    'PAYMENTS',
    'SUBSIDY_TRACKER',
    'FRANCHISES',
    'USERS',
    'ROLES',
    'LEAD_SOURCES',
    'LEAD_STATUSES',
    'PROJECT_STATUSES',
    'INSTALLATION_MILESTONES',
    'PRODUCTS',
    'SUBSIDIES',
    'QUOTATION_MASTERS',
    'DOCUMENT_TYPES',
    'BANK_DETAILS'
);

-- Set mobile = 1 for menus currently visible in Mobile tabs and screens
UPDATE menus
SET mobile = 1
WHERE UPPER(code) IN (
    'LEADS',
    'FOLLOW_UPS',
    'SURVEYS',
    'QUOTATIONS',
    'PROJECTS',
    'FRANCHISES',
    'USERS',
    'ROLES',
    'LEAD_SOURCES',
    'LEAD_STATUSES',
    'PROJECT_STATUSES',
    'INSTALLATION_MILESTONES',
    'PRODUCTS',
    'SUBSIDIES',
    'PACKAGES',
    'QUOTATION_MASTERS',
    'DOCUMENT_TYPES',
    'BANK_DETAILS'
);
