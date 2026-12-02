import type { Pool } from "pg";
import type { IUser, ICreateUserRequest, IUpdateUserRequest, IPaginationQuery } from "../interfaces/user.interface.js";
import { v4 as uuidv4 } from "uuid";

const ACTIVE_ASSIGNMENTS_SELECT_COLUMNS = `
    COALESCE(alc.active_leads_count, 0)::int as "activeLeadsCount",
    COALESCE(apc.active_projects_count, 0)::int as "activeProjectsCount"
`;

const ACTIVE_ASSIGNMENTS_JOIN_SQL = `
    LEFT JOIN (
        SELECT l.assigned_to AS user_uid, COUNT(*)::int AS active_leads_count
        FROM leads l
        LEFT JOIN lead_statuses ls ON l.status_uid = ls.uid
        WHERE l.tenant_uid = $1
          AND l.assigned_to IS NOT NULL
          AND l.is_deleted = 0
          AND COALESCE(l.is_active, 1) = 1
          AND COALESCE(ls.is_closed, 0) = 0
        GROUP BY l.assigned_to
    ) alc ON alc.user_uid = u.uid
    LEFT JOIN (
        SELECT p.project_manager_uid::varchar AS user_uid, COUNT(*)::int AS active_projects_count
        FROM projects p
        LEFT JOIN project_statuses ps ON p.project_status_uid = ps.uid
        WHERE p.tenant_uid::varchar = $1
          AND p.project_manager_uid IS NOT NULL
          AND p.is_deleted = 0
          AND COALESCE(p.is_active, 1) = 1
          AND COALESCE(ps.is_closed, 0) = 0
        GROUP BY p.project_manager_uid::varchar
    ) apc ON apc.user_uid = u.uid
`;

export class UserRepository {
    private readonly pool: Pool;

    constructor(pool: Pool) {
        this.pool = pool;
    }

    async getPaginatedUsers(tenantUid: string, query: IPaginationQuery): Promise<{ users: IUser[]; total: number }> {
        const offset = (query.page - 1) * query.limit;
        const params: any[] = [tenantUid];
        const conditions: string[] = [
            `u.tenant_uid = $1`,
            `COALESCE(r.name, '') != 'Master'`,
            `(
                (SELECT type FROM tenants WHERE uid = $1 AND is_deleted = 0 LIMIT 1) = 0 
                OR (COALESCE(r.name, '') != 'Franchise Owner(Admin)' AND u.is_owner = 0)
            )`
        ];

        if (query.status === "active") {
            conditions.push("u.is_deleted = 0");
        } else if (query.status === "deleted") {
            conditions.push("u.is_deleted = 1");
        }

        if (query.search) {
            params.push(`%${query.search}%`);
            conditions.push(`(u.first_name ILIKE $${params.length} OR u.last_name ILIKE $${params.length} OR (COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) ILIKE $${params.length} OR u.email ILIKE $${params.length} OR COALESCE(r.name, '') ILIKE $${params.length})`);
        }

        if (query.roleUid) {
            params.push(query.roleUid);
            conditions.push(`u.role_uid = $${params.length}`);
        }
        if (query.startDate) {
            params.push(query.startDate);
            conditions.push(`u.created_at::date >= $${params.length}::date`);
        }
        if (query.endDate) {
            params.push(query.endDate);
            conditions.push(`u.created_at::date <= $${params.length}::date`);
        }

        if (query.canSiteSurvey === 1) {
            params.push(1);
            conditions.push(`r.can_site_survey = $${params.length}`);
        }
        if (query.canInstallation === 1) {
            params.push(1);
            conditions.push(`r.can_installation = $${params.length}`);
        }
        if (query.canSale === 1) {
            params.push(1);
            conditions.push(`r.can_sale = $${params.length}`);
        }

        const dir = query.sortOrder === "ASC" ? "ASC" : "DESC";
        const orderByClause =
            query.sortBy === "firstName" || query.sortBy === "name"
                ? `LOWER(COALESCE(u.first_name, '')) ${dir}, LOWER(COALESCE(u.last_name, '')) ${dir}`
                : query.sortBy === "lastName"
                    ? `LOWER(COALESCE(u.last_name, '')) ${dir}`
                    : query.sortBy === "email"
                        ? `LOWER(COALESCE(u.email, '')) ${dir}`
                        : query.sortBy === "roleName"
                            ? `LOWER(COALESCE(r.name, '')) ${dir}`
                            : `u.created_at ${dir}`;

        const whereClause = conditions.join(" AND ");

        const countResult = await this.pool.query(`
            SELECT COUNT(*) 
            FROM users u 
            LEFT JOIN roles r ON u.role_uid = r.uid 
            WHERE ${whereClause}
        `, params);
        const total = parseInt(countResult.rows[0].count, 10);

        params.push(query.limit, offset);
        
        const result = await this.pool.query(
            `SELECT u.id, u.uid, u.tenant_uid as "tenantUid", u.role_uid as "roleUid", 
                    u.first_name as "firstName", u.last_name as "lastName", u.email, u.password, 
                    u.last_login as "lastLogin", u.is_active as "isActive", u.is_owner as "isOwner",
                    u.is_deleted as "isDeleted", 
                    u.created_at as "createdAt", u.updated_at as "updatedAt", u.created_by as "createdBy", 
                    u.updated_by as "updatedBy", u.deleted_by as "deletedBy", r.name as "roleName",
                    COALESCE(r.can_sale, 0) as "canSale", COALESCE(r.can_site_survey, 0) as "canSiteSurvey", COALESCE(r.can_installation, 0) as "canInstallation",
                    ${ACTIVE_ASSIGNMENTS_SELECT_COLUMNS}
             FROM users u
             LEFT JOIN roles r ON u.role_uid = r.uid
             ${ACTIVE_ASSIGNMENTS_JOIN_SQL}
             WHERE ${whereClause}
             ORDER BY ${orderByClause}
             LIMIT $${params.length - 1} OFFSET $${params.length}`,
            params
        );

        return { users: result.rows, total };
    }

    async getAllUsers(
        tenantUid: string,
        status?: "active" | "deleted" | "all",
        canSiteSurvey?: number,
        canInstallation?: number,
        canSale?: number,
        excludeSpecialRoles: boolean = false,
        includeAssignmentCounts: boolean = false,
        onlyActiveAccounts: boolean = false
    ): Promise<IUser[]> {
        const params: any[] = [tenantUid];
        const conditions: string[] = [`u.tenant_uid = $1`];

        if (excludeSpecialRoles) {
            conditions.push(`COALESCE(r.name, '') != 'Master'`);
            conditions.push(`(
                (SELECT type FROM tenants WHERE uid = $1 AND is_deleted = 0 LIMIT 1) = 0 
                OR (COALESCE(r.name, '') != 'Franchise Owner(Admin)' AND u.is_owner = 0)
            )`);
        }

        if (status === "active" || !status) {
            conditions.push("u.is_deleted = 0");
        } else if (status === "deleted") {
            conditions.push("u.is_deleted = 1");
        }

        if (onlyActiveAccounts) {
            conditions.push("u.is_active = 1");
            conditions.push("COALESCE(r.is_deleted, 0) = 0");
            conditions.push("COALESCE(r.is_active, 1) = 1");
        }

        if (canSiteSurvey === 1) {
            params.push(1);
            conditions.push(`r.can_site_survey = $${params.length}`);
        }
        if (canInstallation === 1) {
            params.push(1);
            conditions.push(`r.can_installation = $${params.length}`);
        }
        if (canSale === 1) {
            params.push(1);
            conditions.push(`r.can_sale = $${params.length}`);
        }

        const whereClause = conditions.join(" AND ");

        const assignmentSelect = includeAssignmentCounts ? `, ${ACTIVE_ASSIGNMENTS_SELECT_COLUMNS}` : "";
        const assignmentJoin = includeAssignmentCounts ? ACTIVE_ASSIGNMENTS_JOIN_SQL : "";

        const result = await this.pool.query(
            `SELECT u.id, u.uid, u.tenant_uid as "tenantUid", u.role_uid as "roleUid", 
                    u.first_name as "firstName", u.last_name as "lastName", u.email, u.password, 
                    u.last_login as "lastLogin", u.is_active as "isActive", u.is_owner as "isOwner",
                    u.is_deleted as "isDeleted", 
                    u.created_at as "createdAt", u.updated_at as "updatedAt", u.created_by as "createdBy", 
                    u.updated_by as "updatedBy", u.deleted_by as "deletedBy", r.name as "roleName",
                    COALESCE(r.can_sale, 0) as "canSale", COALESCE(r.can_site_survey, 0) as "canSiteSurvey", COALESCE(r.can_installation, 0) as "canInstallation"${assignmentSelect}
             FROM users u
             LEFT JOIN roles r ON u.role_uid = r.uid
             ${assignmentJoin}
             WHERE ${whereClause}
             ORDER BY u.created_at DESC`,
            params
        );

        return result.rows;
    }

    async getUserByUid(uid: string, tenantUid?: string): Promise<IUser | null> {
        const query = tenantUid
            ? `SELECT u.id, u.uid, u.tenant_uid as "tenantUid", u.role_uid as "roleUid", 
                    u.first_name as "firstName", u.last_name as "lastName", u.email, u.password, 
                    u.last_login as "lastLogin", u.is_active as "isActive", u.is_owner as "isOwner",
                    u.is_deleted as "isDeleted", 
                    u.created_at as "createdAt", u.updated_at as "updatedAt", u.created_by as "createdBy", 
                    u.updated_by as "updatedBy", u.deleted_by as "deletedBy", r.name as "roleName",
                    COALESCE(r.can_sale, 0) as "canSale", COALESCE(r.can_site_survey, 0) as "canSiteSurvey", COALESCE(r.can_installation, 0) as "canInstallation"
             FROM users u
             LEFT JOIN roles r ON u.role_uid = r.uid
             WHERE u.uid = $1 AND u.tenant_uid = $2`
            : `SELECT u.id, u.uid, u.tenant_uid as "tenantUid", u.role_uid as "roleUid", 
                    u.first_name as "firstName", u.last_name as "lastName", u.email, u.password, 
                    u.last_login as "lastLogin", u.is_active as "isActive", u.is_owner as "isOwner",
                    u.is_deleted as "isDeleted", 
                    u.created_at as "createdAt", u.updated_at as "updatedAt", u.created_by as "createdBy", 
                    u.updated_by as "updatedBy", u.deleted_by as "deletedBy", r.name as "roleName",
                    COALESCE(r.can_sale, 0) as "canSale", COALESCE(r.can_site_survey, 0) as "canSiteSurvey", COALESCE(r.can_installation, 0) as "canInstallation"
             FROM users u
             LEFT JOIN roles r ON u.role_uid = r.uid
             WHERE u.uid = $1`;

        const params = tenantUid ? [uid, tenantUid] : [uid];
        const result = await this.pool.query(query, params);

        return result.rows.length > 0 ? result.rows[0] : null;
    }

    async getUserByEmail(email: string, tenantUid: string): Promise<IUser | null> {
        const result = await this.pool.query(
            `SELECT id, uid, tenant_uid as "tenantUid", role_uid as "roleUid", 
                    first_name as "firstName", last_name as "lastName", email, password, 
                    last_login as "lastLogin", is_active as "isActive", is_owner as "isOwner", is_deleted as "isDeleted", 
                    created_at as "createdAt", updated_at as "updatedAt", created_by as "createdBy", 
                    updated_by as "updatedBy", deleted_by as "deletedBy"
             FROM users
             WHERE email = $1 AND tenant_uid = $2 AND is_deleted = 0`,
            [email, tenantUid]
        );

        return result.rows.length > 0 ? result.rows[0] : null;
    }

    async getUserByEmailGlobal(email: string): Promise<IUser | null> {
        const result = await this.pool.query(
            `SELECT id, uid, tenant_uid as "tenantUid", role_uid as "roleUid", 
                    first_name as "firstName", last_name as "lastName", email, password, 
                    last_login as "lastLogin", is_active as "isActive", is_owner as "isOwner", is_deleted as "isDeleted", 
                    created_at as "createdAt", updated_at as "updatedAt", created_by as "createdBy", 
                    updated_by as "updatedBy", deleted_by as "deletedBy"
             FROM users
             WHERE LOWER(email) = LOWER($1)
             LIMIT 1`,
            [email]
        );

        return result.rows.length > 0 ? result.rows[0] : null;
    }

    async createUser(tenantUid: string, data: ICreateUserRequest, createdBy: string): Promise<IUser> {
        const uid = uuidv4();
        const result = await this.pool.query(
            `INSERT INTO users (uid, tenant_uid, role_uid, first_name, last_name, email, password, is_owner, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id, uid, tenant_uid as "tenantUid", role_uid as "roleUid", 
                       first_name as "firstName", last_name as "lastName", email, password, 
                       last_login as "lastLogin", is_active as "isActive", is_owner as "isOwner", 
                       is_deleted as "isDeleted", 
                       created_at as "createdAt", updated_at as "updatedAt", created_by as "createdBy", 
                       updated_by as "updatedBy", deleted_by as "deletedBy"`,
            [uid, tenantUid, data.roleUid, data.firstName, data.lastName, data.email, data.password, data.isOwner ?? 0, createdBy]
        );
        return result.rows[0];
    }

    async updateUser(uid: string, tenantUid: string, data: IUpdateUserRequest, updatedBy: string): Promise<IUser | null> {
        const updates: string[] = [];
        const params: any[] = [];
        let paramIndex = 1;

        if (data.roleUid !== undefined) {
            updates.push(`role_uid = $${paramIndex++}`);
            params.push(data.roleUid);
        }
        if (data.firstName !== undefined) {
            updates.push(`first_name = $${paramIndex++}`);
            params.push(data.firstName);
        }
        if (data.lastName !== undefined) {
            updates.push(`last_name = $${paramIndex++}`);
            params.push(data.lastName);
        }
        if (data.email !== undefined) {
            updates.push(`email = $${paramIndex++}`);
            params.push(data.email);
        }
        if (data.password !== undefined) {
            updates.push(`password = $${paramIndex++}`);
            params.push(data.password);
        }
        if (data.isActive !== undefined) {
            updates.push(`is_active = $${paramIndex++}`);
            params.push(data.isActive);
        }

        if (updates.length === 0) return this.getUserByUid(uid, tenantUid);

        updates.push(`updated_at = CURRENT_TIMESTAMP`);
        updates.push(`updated_by = $${paramIndex++}`);
        params.push(updatedBy);

        const updateQuery = `
            UPDATE users 
            SET ${updates.join(", ")}
            WHERE uid = $${paramIndex++} AND tenant_uid = $${paramIndex} AND is_deleted = 0
            RETURNING id, uid, tenant_uid as "tenantUid", role_uid as "roleUid", 
                      first_name as "firstName", last_name as "lastName", email, password, 
                      last_login as "lastLogin", is_active as "isActive", is_deleted as "isDeleted", 
                      created_at as "createdAt", updated_at as "updatedAt", created_by as "createdBy", 
                      updated_by as "updatedBy", deleted_by as "deletedBy"
        `;
        params.push(uid, tenantUid);

        const result = await this.pool.query(updateQuery, params);
        return result.rows.length > 0 ? result.rows[0] : null;
    }

    async softDeleteUser(uid: string, tenantUid: string, deletedBy: string): Promise<boolean> {
        const result = await this.pool.query(
            `UPDATE users
             SET is_deleted = 1, deleted_by = $1
             WHERE uid = $2 AND tenant_uid = $3 AND is_deleted = 0`,
            [deletedBy, uid, tenantUid]
        );
        return (result.rowCount ?? 0) > 0;
    }

    async restoreUser(uid: string, tenantUid: string, updatedBy: string): Promise<boolean> {
        const result = await this.pool.query(
            `UPDATE users
             SET is_deleted = 0, deleted_by = NULL, updated_by = $1, updated_at = CURRENT_TIMESTAMP
             WHERE uid = $2 AND tenant_uid = $3 AND is_deleted = 1`,
            [updatedBy, uid, tenantUid]
        );
        return (result.rowCount ?? 0) > 0;
    }

    async getActiveAssignmentsCount(uid: string, tenantUid: string): Promise<{ activeLeads: number; activeProjects: number }> {
        const leadsResult = await this.pool.query(
            `SELECT COUNT(*)::int AS count
             FROM leads l
             LEFT JOIN lead_statuses ls ON l.status_uid = ls.uid
             WHERE l.tenant_uid = $1
               AND l.assigned_to = $2
               AND l.is_deleted = 0
               AND COALESCE(l.is_active, 1) = 1
               AND COALESCE(ls.is_closed, 0) = 0`,
            [tenantUid, uid]
        );

        const projectsResult = await this.pool.query(
            `SELECT COUNT(*)::int AS count
             FROM projects p
             LEFT JOIN project_statuses ps ON p.project_status_uid = ps.uid
             WHERE p.tenant_uid::varchar = $1
               AND p.project_manager_uid::varchar = $2
               AND p.is_deleted = 0
               AND COALESCE(p.is_active, 1) = 1
               AND COALESCE(ps.is_closed, 0) = 0`,
            [tenantUid, uid]
        );

        return {
            activeLeads: leadsResult.rows[0]?.count ? parseInt(leadsResult.rows[0].count, 10) : 0,
            activeProjects: projectsResult.rows[0]?.count ? parseInt(projectsResult.rows[0].count, 10) : 0,
        };
    }
}
