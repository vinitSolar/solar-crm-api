export interface IUser {
    id: number;
    uid: string;
    tenantUid: string;
    roleUid: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
    password?: string;
    lastLogin: Date | null;
    isActive: number;
    isOwner: number;
    isDeleted: number;
    createdAt: Date;
    updatedAt: Date;
    createdBy: string | null;
    updatedBy: string | null;
    deletedBy: string | null;
    // Joined fields
    roleName?: string;
    activeLeadsCount?: number;
    activeProjectsCount?: number;
}

export interface ICreateUserRequest {
    roleUid: string;
    firstName: string;
    lastName: string;
    email: string;
    password: string | null;
    isOwner?: number;
}

export interface IUpdateUserRequest {
    roleUid?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    password?: string;
    isActive?: number;
}

export interface IPaginationQuery {
    page: number;
    limit: number;
    search?: string;
    status?: "active" | "deleted" | "all";
    canSiteSurvey?: number;
    canInstallation?: number;
    canSale?: number;
    roleUid?: string;
    startDate?: string;
    endDate?: string;
    sortBy?: string;
    sortOrder?: "ASC" | "DESC";
}

export interface IUserListResponse {
    users: Partial<IUser>[];
    meta: {
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    };
}
