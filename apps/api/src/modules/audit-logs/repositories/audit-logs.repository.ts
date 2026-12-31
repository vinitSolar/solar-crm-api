import type { Pool, PoolClient } from "pg";
import type {
    IAuditLog,
    IAuditLogFiltersMeta,
    IAuditLogPayload,
    IAuditLogListRequest,
} from "../types/audit-logs.types.js";

const AUDIT_LOG_COLUMNS = `
    id, uid, tenant_uid AS "tenantUid", module, record_uid AS "recordUid",
    action, message, metadata, ip_address AS "ipAddress", user_agent AS "userAgent",
    created_at AS "createdAt", created_by AS "createdBy"
`;

const AUDIT_LOG_SELECT_WITH_RELATIONS = `
    al.id,
    al.uid,
    al.tenant_uid AS "tenantUid",
    al.module,
    al.record_uid AS "recordUid",
    al.action,
    al.message,
    al.metadata,
    al.ip_address AS "ipAddress",
    al.user_agent AS "userAgent",
    al.created_at AS "createdAt",
    al.created_by AS "createdBy",
    CASE
        WHEN al.created_by IS NULL THEN 'System'
        ELSE COALESCE(
            NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''),
            u.email,
            'User'
        )
    END AS "actorName",
    u.email AS "actorEmail",
    t.name AS "tenantName"
`;

export class AuditLogRepository {
    private pool: Pool;

    constructor(pool: Pool) {
        this.pool = pool;
    }

    async getTenantType(tenantUid: string): Promise<number | null> {
        const result = await this.pool.query(
            `SELECT type FROM tenants WHERE uid = $1 AND is_deleted = 0 LIMIT 1`,
            [tenantUid],
        );
        return result.rows.length > 0 ? Number(result.rows[0].type) : null;
    }

    /**
     * Store multiple audit logs (used by the update calculation service)
     */
    async createMany(logs: IAuditLogPayload[], client?: PoolClient): Promise<void> {
        if (!logs.length) return;

        const dbClient = client || this.pool;

        const values: any[] = [];
        const placeholders: string[] = [];

        logs.forEach((log, index) => {
            const offset = index * 9;
            placeholders.push(
                `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9})`,
            );

            values.push(
                log.tenantUid || null,
                log.module,
                log.recordUid,
                log.action,
                log.message,
                log.metadata ? JSON.stringify(log.metadata) : null,
                log.ipAddress || null,
                log.userAgent || null,
                log.createdBy || null,
            );
        });

        const query = `
            INSERT INTO audit_logs (tenant_uid, module, record_uid, action, message, metadata, ip_address, user_agent, created_by)
            VALUES ${placeholders.join(", ")}
        `;

        await dbClient.query(query, values);
    }

    /**
     * Store a single audit log
     */
    async create(log: IAuditLogPayload, client?: PoolClient): Promise<IAuditLog> {
        const dbClient = client || this.pool;

        const query = `
            INSERT INTO audit_logs (
                tenant_uid, module, record_uid, action, message, metadata, ip_address, user_agent, created_by
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING ${AUDIT_LOG_COLUMNS}
        `;

        const values = [
            log.tenantUid || null,
            log.module,
            log.recordUid,
            log.action,
            log.message,
            log.metadata || null,
            log.ipAddress || null,
            log.userAgent || null,
            log.createdBy || null,
        ];

        const { rows } = await dbClient.query(query, values);
        return rows[0] as IAuditLog;
    }

    /**
     * Fetch paginated audit logs with actor and tenant names
     */
    async list(params: IAuditLogListRequest): Promise<{ logs: IAuditLog[]; total: number }> {
        const { page = 1, limit = 10, search, filters } = params;
        const offset = (page - 1) * limit;

        const whereClauses: string[] = ["1=1"];
        const values: any[] = [];
        let valueIndex = 1;

        const trimmedSearch = search?.trim();
        if (trimmedSearch) {
            whereClauses.push(
                `(
                    al.message ILIKE $${valueIndex}
                    OR al.module ILIKE $${valueIndex}
                    OR al.action ILIKE $${valueIndex}
                    OR al.record_uid::text ILIKE $${valueIndex}
                    OR COALESCE(al.ip_address, '') ILIKE $${valueIndex}
                    OR CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, '')) ILIKE $${valueIndex}
                    OR COALESCE(u.email, '') ILIKE $${valueIndex}
                    OR COALESCE(t.name, '') ILIKE $${valueIndex}
                )`,
            );
            values.push(`%${trimmedSearch}%`);
            valueIndex++;
        }

        if (filters?.module) {
            whereClauses.push(`LOWER(al.module) = LOWER($${valueIndex})`);
            values.push(filters.module.trim());
            valueIndex++;
        }

        if (filters?.recordUid) {
            whereClauses.push(`al.record_uid::varchar = $${valueIndex}`);
            values.push(filters.recordUid);
            valueIndex++;
        }

        if (filters?.tenantUid) {
            whereClauses.push(`al.tenant_uid::varchar = $${valueIndex}`);
            values.push(filters.tenantUid);
            valueIndex++;
        }

        if (filters?.createdBy) {
            whereClauses.push(`al.created_by::varchar = $${valueIndex}`);
            values.push(filters.createdBy);
            valueIndex++;
        }

        if (filters?.action) {
            whereClauses.push(`LOWER(al.action) = LOWER($${valueIndex})`);
            values.push(filters.action.trim());
            valueIndex++;
        }

        if (filters?.startDate) {
            const rawStart = filters.startDate.trim();
            whereClauses.push(
                /^\d{4}-\d{2}-\d{2}$/.test(rawStart)
                    ? `al.created_at >= $${valueIndex}::date`
                    : `al.created_at >= $${valueIndex}::timestamptz`,
            );
            values.push(rawStart);
            valueIndex++;
        }

        if (filters?.endDate) {
            const rawEnd = filters.endDate.trim();
            whereClauses.push(
                /^\d{4}-\d{2}-\d{2}$/.test(rawEnd)
                    ? `al.created_at < ($${valueIndex}::date + INTERVAL '1 day')`
                    : `al.created_at <= $${valueIndex}::timestamptz`,
            );
            values.push(rawEnd);
            valueIndex++;
        }

        const whereString = whereClauses.join(" AND ");

        const baseFrom = `
            FROM audit_logs al
            LEFT JOIN users u ON al.created_by::varchar = u.uid::varchar
            LEFT JOIN tenants t ON al.tenant_uid::varchar = t.uid::varchar
        `;

        const countQuery = `SELECT COUNT(*) ${baseFrom} WHERE ${whereString}`;
        const countResult = await this.pool.query(countQuery, values);
        const total = parseInt(countResult.rows[0].count, 10);

        const dataQuery = `
            SELECT ${AUDIT_LOG_SELECT_WITH_RELATIONS}
            ${baseFrom}
            WHERE ${whereString}
            ORDER BY al.created_at DESC, al.id DESC
            LIMIT $${valueIndex} OFFSET $${valueIndex + 1}
        `;

        values.push(limit, offset);
        const { rows } = await this.pool.query(dataQuery, values);

        return { logs: rows as IAuditLog[], total };
    }

    async getFilterOptions(scopedTenantUid: string | null, isHeadOffice: boolean): Promise<IAuditLogFiltersMeta> {
        const tenantWhere = scopedTenantUid ? `WHERE tenant_uid::varchar = $1` : "";
        const tenantParams = scopedTenantUid ? [scopedTenantUid] : [];

        const [modulesRes, actionsRes, actorsRes, tenantsRes] = await Promise.all([
            this.pool.query(
                `SELECT DISTINCT module FROM audit_logs ${tenantWhere} ORDER BY module ASC`,
                tenantParams,
            ),
            this.pool.query(
                `SELECT DISTINCT action FROM audit_logs ${tenantWhere} ORDER BY action ASC`,
                tenantParams,
            ),
            this.pool.query(
                `SELECT DISTINCT
                    u.uid,
                    COALESCE(
                        NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''),
                        u.email,
                        'User'
                    ) AS name,
                    COALESCE(u.email, '') AS email
                 FROM audit_logs al
                 JOIN users u ON al.created_by::varchar = u.uid::varchar
                 ${scopedTenantUid ? "WHERE al.tenant_uid::varchar = $1" : ""}
                 ORDER BY name ASC`,
                tenantParams,
            ),
            isHeadOffice
                ? this.pool.query(
                      `SELECT uid, name, type FROM tenants WHERE is_deleted = 0 ORDER BY type ASC, name ASC`,
                  )
                : Promise.resolve({ rows: [] }),
        ]);

        return {
            isHeadOffice,
            modules: modulesRes.rows.map((r) => String(r.module)).filter(Boolean),
            actions: actionsRes.rows.map((r) => String(r.action)).filter(Boolean),
            actors: actorsRes.rows.map((r) => ({
                uid: String(r.uid),
                name: String(r.name),
                email: String(r.email),
            })),
            tenants: tenantsRes.rows.map((r) => ({
                uid: String(r.uid),
                name: String(r.name),
                type: Number(r.type ?? 1),
            })),
        };
    }
}
