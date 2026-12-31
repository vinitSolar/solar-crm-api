import type { Pool } from "pg";
import type {
    ICustomerOverviewFollowUp,
    ICustomerOverviewLead,
    ICustomerOverviewProject,
    ICustomerOverviewResponse,
    ICustomerOverviewSurvey,
    IQuickSearchItem,
} from "../types/quick-search.types.js";

export interface IUserSearchAccess {
    showAllLeads: boolean;
    showAllSurveys: boolean;
    canViewLeads: boolean;
    canViewProjects: boolean;
    canViewSurveys: boolean;
    canViewFollowUps: boolean;
}

export class QuickSearchRepository {
    private readonly pool: Pool;

    constructor(pool: Pool) {
        this.pool = pool;
    }

    async getUserAccess(tenantUid: string, userUid: string, roleUid: string): Promise<IUserSearchAccess> {
        const [roleRes, permsRes] = await Promise.all([
            this.pool.query(
                `SELECT name, COALESCE(show_all_leads, 0) AS show_all_leads, COALESCE(show_all_surveys, 0) AS show_all_surveys, COALESCE(can_sale, 0) AS can_sale
                 FROM roles WHERE uid = $1 AND tenant_uid = $2 AND is_deleted = 0 LIMIT 1`,
                [roleUid, tenantUid],
            ),
            this.pool.query(
                `SELECT UPPER(m.code) AS code, COALESCE(ump.can_view, rmp.can_view, 0) AS can_view
                 FROM menus m
                 LEFT JOIN role_menu_permissions rmp ON m.uid = rmp.menu_uid AND rmp.role_uid = $1 AND rmp.tenant_uid = $3
                 LEFT JOIN user_menu_permissions ump ON m.uid = ump.menu_uid AND ump.user_uid = $2 AND ump.tenant_uid = $3
                 WHERE m.is_active = 1 AND m.deleted_at IS NULL
                   AND UPPER(m.code) IN ('DASHBOARD', 'LEADS', 'PROJECTS', 'SURVEYS', 'FOLLOW_UPS')`,
                [roleUid, userUid, tenantUid],
            ),
        ]);

        const role = roleRes.rows[0];
        const roleName = String(role?.name ?? "").trim().toLowerCase();
        const isMasterOrAdmin = roleName === "master" || roleName.includes("admin") || roleName.includes("owner");

        const permMap = new Map<string, number>();
        for (const r of permsRes.rows) {
            permMap.set(String(r.code), Number(r.can_view ?? 0));
        }

        const hasDashboard = permMap.get("DASHBOARD") === 1;
        return {
            showAllLeads: isMasterOrAdmin || Number(role?.show_all_leads ?? 0) === 1,
            showAllSurveys: isMasterOrAdmin || Number(role?.show_all_surveys ?? 0) === 1,
            canViewLeads: isMasterOrAdmin || hasDashboard || permMap.get("LEADS") === 1,
            canViewProjects: isMasterOrAdmin || hasDashboard || permMap.get("PROJECTS") === 1,
            canViewSurveys: isMasterOrAdmin || hasDashboard || permMap.get("SURVEYS") === 1,
            canViewFollowUps:
                isMasterOrAdmin ||
                hasDashboard ||
                permMap.get("FOLLOW_UPS") === 1 ||
                Number(role?.can_sale ?? 0) === 1,
        };
    }

    async search(
        tenantUid: string,
        userUid: string,
        rawQuery: string,
        access: IUserSearchAccess,
        limit = 10,
    ): Promise<IQuickSearchItem[]> {
        const q = rawQuery.trim();
        if (!q) return [];

        const anyPermitted =
            access.canViewLeads || access.canViewProjects || access.canViewSurveys || access.canViewFollowUps;
        if (!anyPermitted) return [];

        const like = `%${q}%`;
        const prefixLike = `${q}%`;
        const digitsOnly = q.replace(/\D/g, "");
        const hasDigitsSearch = digitsOnly.length >= 3;
        const digitsLike = `%${digitsOnly}%`;
        const maxRows = Math.min(Math.max(limit, 5), 20);

        const params: any[] = [tenantUid, like, prefixLike, q, maxRows];
        const unrestrictedScope = access.showAllLeads && access.showAllSurveys;
        let scopeCondition = "";
        if (!unrestrictedScope) {
            params.push(userUid);
            const uIdx = `$${params.length}`;
            scopeCondition = `AND (
                ${access.showAllLeads ? "TRUE" : `(l.assigned_to = ${uIdx} OR l.created_by = ${uIdx})`}
                OR EXISTS (
                    SELECT 1 FROM site_surveys ss_acc
                    WHERE ss_acc.lead_uid = l.uid AND ss_acc.tenant_uid = l.tenant_uid AND ss_acc.is_deleted = 0
                      AND (${access.showAllSurveys ? "TRUE" : `ss_acc.assigned_to = ${uIdx} OR ss_acc.created_by = ${uIdx} OR ss_acc.updated_by = ${uIdx}`})
                )
                OR EXISTS (
                    SELECT 1 FROM projects p_acc
                    WHERE p_acc.lead_uid::varchar = l.uid AND p_acc.tenant_uid::varchar = l.tenant_uid AND p_acc.is_deleted = 0
                      AND (p_acc.project_manager_uid::varchar = ${uIdx} OR p_acc.created_by::varchar = ${uIdx})
                )
              )`;
        }
        let digitsClause = "";
        if (hasDigitsSearch) {
            params.push(digitsLike);
            const dIdx = `$${params.length}`;
            digitsClause = `
                OR REGEXP_REPLACE(COALESCE(l.mobile_number, ''), '[^0-9]', '', 'g') LIKE ${dIdx}
                OR REGEXP_REPLACE(COALESCE(l.alternate_number, ''), '[^0-9]', '', 'g') LIKE ${dIdx}
                OR REGEXP_REPLACE(COALESCE(l.consumer_account_number, ''), '[^0-9]', '', 'g') LIKE ${dIdx}
            `;
        }

        const result = await this.pool.query(
            `
            SELECT
                l.uid AS "leadUid",
                l.lead_number AS "leadNumber",
                TRIM(CONCAT_WS(' ', l.first_name, l.last_name)) AS "customerName",
                l.mobile_number AS "mobileNumber",
                l.city,
                l.pin_code AS "pinCode",
                ls.name AS "statusName",
                ls.color AS "statusColor",
                COALESCE(
                    (SELECT q2.system_size FROM quotations q2 WHERE q2.lead_uid::varchar = l.uid AND q2.is_deleted = 0 ORDER BY q2.created_at DESC LIMIT 1),
                    l.system_size
                )::float AS "systemKw",
                lp.uid AS "projectUid",
                lp."projectNumber",
                COALESCE((SELECT COUNT(*)::int FROM site_surveys ss_c WHERE ss_c.lead_uid = l.uid AND ss_c.tenant_uid = l.tenant_uid AND ss_c.is_deleted = 0), 0) AS "surveyCount",
                COALESCE((SELECT COUNT(*)::int FROM follow_ups fu_c WHERE fu_c.lead_uid = l.uid AND fu_c.tenant_uid = l.tenant_uid AND fu_c.is_deleted = 0 AND fu_c.is_active = 1 AND fu_c.status = 'scheduled'), 0) AS "followUpCount"
            FROM leads l
            LEFT JOIN lead_statuses ls ON l.status_uid = ls.uid
            LEFT JOIN LATERAL (
                SELECT p.uid::varchar AS uid, p.project_number AS "projectNumber", p.project_name AS "projectName"
                FROM projects p
                WHERE p.lead_uid::varchar = l.uid AND p.tenant_uid::varchar = l.tenant_uid AND p.is_deleted = 0
                ORDER BY p.created_at DESC
                LIMIT 1
            ) lp ON true
            WHERE l.tenant_uid = $1
              AND l.is_deleted = 0
              ${scopeCondition}
              AND (
                  COALESCE(l.lead_number, '') ILIKE $2
                  OR CONCAT_WS(' ', l.first_name, l.last_name) ILIKE $2
                  OR COALESCE(l.first_name, '') ILIKE $2
                  OR COALESCE(l.last_name, '') ILIKE $2
                  OR COALESCE(l.mobile_number, '') ILIKE $2
                  OR COALESCE(l.alternate_number, '') ILIKE $2
                  OR COALESCE(l.email, '') ILIKE $2
                  OR COALESCE(l.consumer_account_number, '') ILIKE $2
                  OR COALESCE(l.pin_code, '') ILIKE $2
                  OR COALESCE(l.city, '') ILIKE $2
                  ${digitsClause}
                  OR EXISTS (
                      SELECT 1 FROM projects p_m
                      WHERE p_m.lead_uid::varchar = l.uid AND p_m.tenant_uid::varchar = l.tenant_uid AND p_m.is_deleted = 0
                        AND (COALESCE(p_m.project_number, '') ILIKE $2 OR COALESCE(p_m.project_name, '') ILIKE $2)
                  )
                  OR EXISTS (
                      SELECT 1 FROM site_surveys ss_m
                      LEFT JOIN users u_s ON ss_m.assigned_to = u_s.uid
                      WHERE ss_m.lead_uid = l.uid AND ss_m.tenant_uid = l.tenant_uid AND ss_m.is_deleted = 0
                        AND CONCAT_WS(' ', u_s.first_name, u_s.last_name) ILIKE $2
                  )
                  OR EXISTS (
                      SELECT 1 FROM follow_ups fu_m
                      WHERE fu_m.lead_uid = l.uid AND fu_m.tenant_uid = l.tenant_uid AND fu_m.is_deleted = 0 AND fu_m.is_active = 1
                        AND COALESCE(fu_m.notes, '') ILIKE $2
                  )
              )
            ORDER BY
                CASE
                    WHEN LOWER(COALESCE(l.lead_number, '')) = LOWER($4)
                      OR LOWER(COALESCE(lp."projectNumber", '')) = LOWER($4) THEN 0
                    WHEN COALESCE(l.lead_number, '') ILIKE $3
                      OR COALESCE(lp."projectNumber", '') ILIKE $3 THEN 1
                    WHEN COALESCE(l.mobile_number, '') ILIKE $3 THEN 2
                    WHEN CONCAT_WS(' ', l.first_name, l.last_name) ILIKE $3 THEN 3
                    ELSE 4
                END,
                l.updated_at DESC
            LIMIT $5
            `,
            params,
        );

        return result.rows.map((r) => {
            const hasProject = Boolean(r.projectUid);
            const surveyCount = Number(r.surveyCount ?? 0);
            const followUpCount = Number(r.followUpCount ?? 0);
            const summaryTags: string[] = [];
            if (hasProject) summaryTags.push("Project");
            if (surveyCount > 0) summaryTags.push(surveyCount === 1 ? "Survey" : `${surveyCount} Surveys`);
            if (followUpCount > 0) summaryTags.push("Follow-up");

            const loc = [r.pinCode, r.city].filter(Boolean).join(" · ");
            const subtitleParts = [r.mobileNumber, loc, summaryTags.join(" · ")].filter(Boolean);

            return {
                id: `customer:${r.leadUid}`,
                kind: "lead" as const,
                leadUid: String(r.leadUid),
                projectUid: r.projectUid ? String(r.projectUid) : null,
                projectNumber: r.projectNumber ? String(r.projectNumber) : null,
                title: String(r.customerName || "Customer"),
                subtitle: subtitleParts.join(" · ") || "Customer record",
                codeBadge: r.leadNumber ? String(r.leadNumber) : null,
                statusLabel: r.statusName ? String(r.statusName) : "Lead",
                statusColor: r.statusColor ? String(r.statusColor) : "#2563EB",
                mobileNumber: r.mobileNumber ? String(r.mobileNumber) : null,
                city: r.city ? String(r.city) : null,
                pinCode: r.pinCode ? String(r.pinCode) : null,
                systemKw: r.systemKw != null ? Number(r.systemKw) : null,
                hasProject,
                surveyCount,
                followUpCount,
            };
        });
    }

    async getCustomerOverview(
        tenantUid: string,
        userUid: string,
        access: IUserSearchAccess,
        params: { leadUid?: string; projectUid?: string; surveyUid?: string },
    ): Promise<ICustomerOverviewResponse | null> {
        let resolvedLeadUid = params.leadUid?.trim() || "";

        if (!resolvedLeadUid && params.projectUid) {
            const projRes = await this.pool.query(
                `SELECT lead_uid::varchar AS "leadUid" FROM projects WHERE uid::varchar = $1 AND tenant_uid::varchar = $2 AND is_deleted = 0 LIMIT 1`,
                [params.projectUid, tenantUid],
            );
            resolvedLeadUid = String(projRes.rows[0]?.leadUid ?? "");
        }

        if (!resolvedLeadUid && params.surveyUid) {
            const srvRes = await this.pool.query(
                `SELECT lead_uid AS "leadUid" FROM site_surveys WHERE uid = $1 AND tenant_uid = $2 AND is_deleted = 0 LIMIT 1`,
                [params.surveyUid, tenantUid],
            );
            resolvedLeadUid = String(srvRes.rows[0]?.leadUid ?? "");
        }

        if (!resolvedLeadUid) return null;

        const leadRes = await this.pool.query(
            `
            SELECT
                l.uid,
                COALESCE(l.lead_number, '') AS "leadNumber",
                COALESCE(l.first_name, '') AS "firstName",
                COALESCE(l.last_name, '') AS "lastName",
                COALESCE(l.mobile_number, '') AS "mobileNumber",
                COALESCE(l.alternate_number, '') AS "alternateNumber",
                COALESCE(l.email, '') AS email,
                COALESCE(l.address, '') AS address,
                COALESCE(l.landmark, '') AS landmark,
                COALESCE(l.locality, '') AS locality,
                COALESCE(l.city, '') AS city,
                COALESCE(l.state, '') AS state,
                COALESCE(l.pin_code, '') AS "pinCode",
                COALESCE(l.consumer_account_number, '') AS "consumerAccountNumber",
                COALESCE(l.category, 1) AS category,
                COALESCE(l.system_size, 0)::float AS "systemSize",
                COALESCE(
                    (SELECT q.system_size FROM quotations q WHERE q.lead_uid::varchar = l.uid AND q.is_deleted = 0 ORDER BY q.created_at DESC LIMIT 1),
                    l.system_size,
                    0
                )::float AS "finalSystemSize",
                COALESCE(l.monthly_bill_amount, 0)::float AS "monthlyBillAmount",
                COALESCE(ls.name, 'New') AS "statusName",
                COALESCE(ls.color, '#2563EB') AS "statusColor",
                COALESCE(lsrc.name, '') AS "sourceName",
                COALESCE(lsrc.color, '#64748B') AS "sourceColor",
                COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), ''), 'Unassigned') AS "assignedUserName",
                COALESCE(l.referred_by, '') AS "referredBy",
                COALESCE(n.note, '') AS remarks,
                l.is_deleted AS "isDeleted",
                l.created_at AS "createdAt",
                l.updated_at AS "updatedAt",
                l.assigned_to AS "assignedTo",
                l.created_by AS "createdBy"
            FROM leads l
            LEFT JOIN LATERAL (SELECT note FROM notes WHERE module = 'lead' AND module_uid = l.uid AND is_deleted = 0 ORDER BY created_at DESC LIMIT 1) n ON true
            LEFT JOIN lead_statuses ls ON l.status_uid = ls.uid
            LEFT JOIN lead_sources lsrc ON l.lead_source_uid = lsrc.uid
            LEFT JOIN users u ON l.assigned_to = u.uid
            WHERE l.uid = $1 AND l.tenant_uid = $2
            LIMIT 1
            `,
            [resolvedLeadUid, tenantUid],
        );

        const rawLead = leadRes.rows[0];
        if (!rawLead) return null;

        if (!access.showAllLeads && rawLead.assignedTo !== userUid && rawLead.createdBy !== userUid) {
            const relatedAccess = await this.pool.query(
                `SELECT EXISTS (
                    SELECT 1 FROM site_surveys ss WHERE ss.lead_uid = $1 AND ss.tenant_uid = $2 AND ss.is_deleted = 0 AND (ss.assigned_to = $3 OR ss.created_by = $3)
                 ) OR EXISTS (
                    SELECT 1 FROM projects p WHERE p.lead_uid::varchar = $1 AND p.tenant_uid::varchar = $2 AND p.is_deleted = 0 AND (p.project_manager_uid::varchar = $3 OR p.created_by::varchar = $3)
                 ) AS ok`,
                [resolvedLeadUid, tenantUid, userUid],
            );
            if (!relatedAccess.rows[0]?.ok) return null;
        }

        const [projectsRes, followUpsRes, surveysRes] = await Promise.all([
            access.canViewProjects
                ? this.pool.query(
                      `
                      SELECT
                          p.uid::varchar AS uid,
                          COALESCE(p.project_number, '') AS "projectNumber",
                          COALESCE(p.project_name, '') AS "projectName",
                          COALESCE(ps.name, 'Not Started') AS "statusName",
                          COALESCE(ps.color, '#2563EB') AS "statusColor",
                          COALESCE(
                              NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), ''),
                              NULLIF(TRIM(CONCAT(cu.first_name, ' ', COALESCE(cu.last_name, ''))), ''),
                              'Unassigned'
                          ) AS "projectManagerName",
                          p.project_date AS "projectDate",
                          COALESCE(q.system_size, l.system_size, 0)::float AS "finalSystemSize",
                          COALESCE(NULLIF(q.net_customer_cost, 0), q.grand_total, 0)::float AS "quotedPrice",
                          COALESCE(pn.note, '') AS remarks,
                          COALESCE((SELECT COUNT(*)::int FROM project_installation_milestones pim WHERE pim.project_uid::varchar = p.uid::varchar AND pim.is_deleted = 0), 0) AS "totalMilestones",
                          COALESCE((SELECT COUNT(*)::int FROM project_installation_milestones pim WHERE pim.project_uid::varchar = p.uid::varchar AND pim.is_deleted = 0 AND pim.status = 2), 0) AS "completedMilestones",
                          COALESCE((SELECT COUNT(*)::int FROM project_installation_milestones pim WHERE pim.project_uid::varchar = p.uid::varchar AND pim.is_deleted = 0 AND pim.status = 1), 0) AS "inProgressMilestones",
                          p.created_at AS "createdAt"
                      FROM projects p
                      LEFT JOIN project_statuses ps ON p.project_status_uid::varchar = ps.uid::varchar
                      LEFT JOIN users u ON p.project_manager_uid::varchar = u.uid
                      LEFT JOIN users cu ON p.created_by::varchar = cu.uid
                      LEFT JOIN leads l ON p.lead_uid::varchar = l.uid
                      LEFT JOIN quotations q ON p.quotation_uid::varchar = q.uid
                      LEFT JOIN LATERAL (SELECT note FROM notes WHERE module = 'project' AND module_uid = p.uid::varchar AND is_deleted = 0 ORDER BY created_at DESC LIMIT 1) pn ON true
                      WHERE p.lead_uid::varchar = $1 AND p.tenant_uid::varchar = $2 AND p.is_deleted = 0
                      ORDER BY p.created_at DESC
                      `,
                      [resolvedLeadUid, tenantUid],
                  )
                : Promise.resolve({ rows: [] }),

            access.canViewFollowUps || access.canViewLeads
                ? this.pool.query(
                      `
                      SELECT
                          fu.uid,
                          fu.follow_up_date AS "followUpDate",
                          COALESCE(fu.status, 'scheduled') AS status,
                          COALESCE(fu.notes, '') AS notes,
                          COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), ''), u.email, 'Unassigned') AS "assignedToName",
                          COALESCE(fu.is_active, 0) AS "isActive",
                          fu.created_at AS "createdAt"
                      FROM follow_ups fu
                      LEFT JOIN users u ON fu.assigned_to = u.uid
                      WHERE fu.lead_uid = $1 AND fu.tenant_uid = $2 AND fu.is_deleted = 0
                      ORDER BY fu.is_active DESC, fu.follow_up_date DESC
                      LIMIT 10
                      `,
                      [resolvedLeadUid, tenantUid],
                  )
                : Promise.resolve({ rows: [] }),

            access.canViewSurveys
                ? this.pool.query(
                      `
                      SELECT
                          ss.uid,
                          ss.scheduled_at AS "scheduledAt",
                          COALESCE(ss.status, 0)::int AS status,
                          COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), ''), 'Unassigned') AS "assignedUserName",
                          COALESCE(sn.note, '') AS remarks,
                          ssd.roof_area_sqft::float AS "roofAreaSqft",
                          ssd.shading::int AS shading,
                          ssd.connection_type::int AS "connectionType",
                          ssd.sanctioned_load_kw::float AS "sanctionedLoadKw",
                          ssd.recommended_kw::float AS "recommendedKw",
                          ssd.needs_structure_extension::int AS "needsStructureExtension",
                          ssd.needs_optimizer::int AS "needsOptimizer",
                          ssd.optimizer_count::int AS "optimizerCount",
                          COALESCE(ssd.discom, '') AS discom,
                          COALESCE(dn.note, '') AS "detailsNotes",
                          ssd.latitude::float AS latitude,
                          ssd.longitude::float AS longitude,
                          ss.created_at AS "createdAt"
                      FROM site_surveys ss
                      LEFT JOIN users u ON ss.assigned_to = u.uid
                      LEFT JOIN LATERAL (SELECT note FROM notes WHERE tenant_uid = ss.tenant_uid AND module = 'site_survey' AND module_uid = ss.uid AND is_deleted = 0 ORDER BY created_at DESC LIMIT 1) sn ON true
                      LEFT JOIN site_survey_details ssd ON ssd.site_survey_uid = ss.uid AND ssd.tenant_uid = ss.tenant_uid AND ssd.is_deleted = 0
                      LEFT JOIN LATERAL (SELECT note FROM notes WHERE tenant_uid = ss.tenant_uid AND module = 'site_survey_details' AND module_uid = ssd.uid AND is_deleted = 0 ORDER BY created_at DESC LIMIT 1) dn ON true
                      WHERE ss.lead_uid = $1 AND ss.tenant_uid = $2 AND ss.is_deleted = 0
                        ${access.showAllSurveys ? "" : "AND (ss.assigned_to = $3 OR ss.created_by = $3 OR ss.updated_by = $3)"}
                      ORDER BY ss.scheduled_at DESC NULLS LAST, ss.created_at DESC
                      `,
                      access.showAllSurveys ? [resolvedLeadUid, tenantUid] : [resolvedLeadUid, tenantUid, userUid],
                  )
                : Promise.resolve({ rows: [] }),
        ]);

        const lead: ICustomerOverviewLead = {
            uid: String(rawLead.uid),
            leadNumber: String(rawLead.leadNumber),
            firstName: String(rawLead.firstName),
            lastName: String(rawLead.lastName),
            mobileNumber: String(rawLead.mobileNumber),
            alternateNumber: String(rawLead.alternateNumber),
            email: String(rawLead.email),
            address: String(rawLead.address),
            landmark: String(rawLead.landmark),
            locality: String(rawLead.locality),
            city: String(rawLead.city),
            state: String(rawLead.state),
            pinCode: String(rawLead.pinCode),
            consumerAccountNumber: String(rawLead.consumerAccountNumber),
            category: Number(rawLead.category ?? 1),
            systemSize: Number(rawLead.systemSize ?? 0),
            finalSystemSize: Number(rawLead.finalSystemSize ?? 0),
            monthlyBillAmount: Number(rawLead.monthlyBillAmount ?? 0),
            statusName: String(rawLead.statusName),
            statusColor: String(rawLead.statusColor),
            sourceName: String(rawLead.sourceName),
            sourceColor: String(rawLead.sourceColor),
            assignedUserName: String(rawLead.assignedUserName),
            referredBy: String(rawLead.referredBy),
            remarks: String(rawLead.remarks),
            isDeleted: Number(rawLead.isDeleted ?? 0),
            createdAt: String(rawLead.createdAt ?? ""),
            updatedAt: String(rawLead.updatedAt ?? ""),
        };

        return {
            lead,
            projects: projectsRes.rows as ICustomerOverviewProject[],
            followUps: followUpsRes.rows as ICustomerOverviewFollowUp[],
            surveys: surveysRes.rows as ICustomerOverviewSurvey[],
        };
    }
}
