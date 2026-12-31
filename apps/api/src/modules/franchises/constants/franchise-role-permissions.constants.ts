export interface IFranchiseRoleDef {
    name: string;
    description: string;
    canSale: number;
    canSiteSurvey: number;
    canInstallation: number;
    showAllLeads?: number;
    showAllSurveys?: number;
}

export interface IPermissionAction {
    canView: number;
    canCreate: number;
    canEdit: number;
    canDelete: number;
    canSetting: number;
}

export const DEFAULT_FRANCHISE_ROLES: IFranchiseRoleDef[] = [
    {
        name: "Franchise Owner(Admin)",
        description: "Full access to franchise operations",
        canSale: 1,
        canSiteSurvey: 1,
        canInstallation: 1,
        showAllLeads: 1,
        showAllSurveys: 1,
    },
    {
        name: "Sales Executive",
        description: "Manage leads, quotations, and sales pipeline",
        canSale: 1,
        canSiteSurvey: 0,
        canInstallation: 0,
        showAllLeads: 0,
        showAllSurveys: 0,
    },
    {
        name: "Survey Engineer",
        description: "Conduct site surveys and upload reports",
        canSale: 0,
        canSiteSurvey: 1,
        canInstallation: 0,
        showAllLeads: 0,
        showAllSurveys: 0,
    },
    {
        name: "Backoffice",
        description: "Manage backoffice administrative tasks",
        canSale: 0,
        canSiteSurvey: 0,
        canInstallation: 0,
        showAllLeads: 0,
        showAllSurveys: 0,
    },
    {
        name: "Warehouse / Procurement",
        description: "Manage inventory and procurement",
        canSale: 0,
        canSiteSurvey: 0,
        canInstallation: 0,
        showAllLeads: 0,
        showAllSurveys: 0,
    },
    {
        name: "Installer",
        description: "Handle on-site solar installations",
        canSale: 0,
        canSiteSurvey: 0,
        canInstallation: 1,
        showAllLeads: 0,
        showAllSurveys: 0,
    },
];

export const FRANCHISE_LOOKUP_MENUS = [
    'ROLES',
    'DOCUMENT_TYPES',
    'INSTALLATION_MILESTONES',
    'LEAD_SOURCES',
    'LEAD_STATUSES',
    'PRODUCT_BRANDS',
    'PRODUCT_CATEGORIES',
    'PRODUCT_SPECIFICATIONS',
    'PRODUCT_UNITS',
    'PROJECT_STATUSES',
    'QUOTATION_MASTERS',
    'QUOTATION_TERMS',
    'QUOTATION_SCOPE',
    'STATE_SUBSIDY_RULES',
    'SUBSIDY_DOCUMENT_TYPES',
    'BANK_DETAILS',
    'SUBSIDIES',
    'PACKAGES',
    'PRODUCTS',
];

const READ_ONLY_PERMISSION: IPermissionAction = {
    canView: 1,
    canCreate: 0,
    canEdit: 0,
    canDelete: 0,
    canSetting: 0,
};

const NO_PERMISSION: IPermissionAction = {
    canView: 0,
    canCreate: 0,
    canEdit: 0,
    canDelete: 0,
    canSetting: 0,
};

export function getDefaultPermissionForFranchiseRole(
    roleName: string,
    menuCode: string
): IPermissionAction {
    const code = menuCode.toUpperCase();

    // 1. Head Office strictly forbidden menus for all franchise roles:
    if (code === "FRANCHISES" || code === "PLATFORM_SETTINGS") {
        return NO_PERMISSION;
    }

    // 2. Master lookup & configuration data: Franchise Owner(Admin) can manage Installation Milestones,
    // while all other franchise roles get read-only view access so mobile and web applications can
    // populate dropdowns, status pills, and filters.
    if (roleName === "Franchise Owner(Admin)" && code === "INSTALLATION_MILESTONES") {
        return { canView: 1, canCreate: 1, canEdit: 1, canDelete: 1, canSetting: 1 };
    }

    if (FRANCHISE_LOOKUP_MENUS.includes(code)) {
        return READ_ONLY_PERMISSION;
    }

    switch (roleName) {
        case "Franchise Owner(Admin)": {
            if (["DASHBOARD", "LEADS", "SURVEYS", "QUOTATIONS", "PROJECTS", "PAYMENTS", "SUBSIDY_TRACKER", "FOLLOW_UPS", "CALENDAR"].includes(code)) {
                return { canView: 1, canCreate: 1, canEdit: 1, canDelete: 1, canSetting: 0 };
            }
            if (["USERS", "ROLES"].includes(code)) {
                return { canView: 1, canCreate: 1, canEdit: 1, canDelete: 1, canSetting: 1 };
            }
            if (code === "AUDIT_LOGS") {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 1 };
            }
            if (["PRODUCTS", "PACKAGES"].includes(code)) {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            return NO_PERMISSION;
        }

        case "Sales Executive": {
            if (code === "DASHBOARD" || code === "PROJECTS" || code === "SUBSIDY_TRACKER" || code === "PRODUCTS" || code === "PACKAGES" || code === "USERS") {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            if (code === "LEADS" || code === "QUOTATIONS" || code === "FOLLOW_UPS" || code === "CALENDAR") {
                return { canView: 1, canCreate: 1, canEdit: 1, canDelete: 0, canSetting: 0 };
            }
            if (code === "SURVEYS" || code === "PAYMENTS") {
                return { canView: 1, canCreate: 1, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            return NO_PERMISSION;
        }

        case "Survey Engineer": {
            if (code === "DASHBOARD" || code === "LEADS" || code === "PROJECTS" || code === "SUBSIDY_TRACKER" || code === "USERS") {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            if (code === "SURVEYS" || code === "CALENDAR") {
                return { canView: 1, canCreate: 1, canEdit: 1, canDelete: 0, canSetting: 0 };
            }
            return NO_PERMISSION;
        }

        case "Installer": {
            if (code === "DASHBOARD" || code === "USERS") {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            if (code === "PROJECTS" || code === "SUBSIDY_TRACKER") {
                return { canView: 1, canCreate: 0, canEdit: 1, canDelete: 0, canSetting: 0 };
            }
            return NO_PERMISSION;
        }

        case "Backoffice": {
            if (code === "DASHBOARD" || code === "PRODUCTS" || code === "PACKAGES" || code === "USERS") {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            if (code === "LEADS" || code === "SURVEYS" || code === "PROJECTS" || code === "CALENDAR") {
                return { canView: 1, canCreate: 0, canEdit: 1, canDelete: 0, canSetting: 0 };
            }
            if (code === "QUOTATIONS" || code === "PAYMENTS" || code === "SUBSIDY_TRACKER") {
                return { canView: 1, canCreate: 1, canEdit: 1, canDelete: 0, canSetting: 0 };
            }
            return NO_PERMISSION;
        }

        case "Warehouse / Procurement": {
            if (code === "DASHBOARD" || code === "PROJECTS" || code === "SUBSIDY_TRACKER" || code === "PRODUCTS" || code === "PACKAGES" || code === "USERS") {
                return { canView: 1, canCreate: 0, canEdit: 0, canDelete: 0, canSetting: 0 };
            }
            return NO_PERMISSION;
        }

        default:
            if (code === "USERS") {
                return READ_ONLY_PERMISSION;
            }
            return NO_PERMISSION;
    }
}
