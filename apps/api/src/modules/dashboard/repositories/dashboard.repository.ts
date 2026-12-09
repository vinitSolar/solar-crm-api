import type { Pool } from "pg";

export interface FranchiseAnalyticsRow {
  uid: string;
  code: string;
  name: string;
  type: number;
  isActive: number;
  onboardingStatus: number;
  city: string;
  state: string;
  leadsCount: number;
  surveysCount: number;
  quotationsCount: number;
  projectsCount: number;
  totalKw: number;
  collectedRevenue: number;
  pendingAmount: number;
  subsidiesCount: number;
  usersCount: number;
}

export interface DashboardAnalyticsResponse {
  scope: {
    isHeadOffice: boolean;
    tenantUid: string;
    tenantName: string;
    selectedTenantUid: string | null;
  };
  franchisesSummary: {
    total: number;
    active: number;
    inactive: number;
    pendingOnboarding: number;
    approvedOnboarding: number;
  } | null;
  franchiseBreakdown: FranchiseAnalyticsRow[];
  overview: {
    leads: {
      total: number;
      active: number;
      closed: number;
      archived: number;
      totalSystemKw: number;
      newThisMonth: number;
      followUpsScheduled: number;
      followUpsDueToday: number;
      followUpsOverdue: number;
    };
    surveys: {
      total: number;
      scheduled: number;
      completed: number;
      cancelled: number;
      rescheduled: number;
    };
    quotations: {
      total: number;
      draft: number;
      sent: number;
      approved: number;
      rejected: number;
      converted: number;
      totalValue: number;
      approvedValue: number;
      totalKw: number;
    };
    projects: {
      total: number;
      active: number;
      completed: number;
      totalKw: number;
    };
    payments: {
      totalCollected: number;
      monthlyCollected: number;
      totalContractValue: number;
      pendingReceivable: number;
      transactionsCount: number;
      paidCount: number;
      pendingCount: number;
    };
    subsidies: {
      total: number;
      notStarted: number;
      inProgress: number;
      approved: number;
      released: number;
      totalExpected: number;
      totalApproved: number;
      totalReceived: number;
    };
    team: {
      totalUsers: number;
      activeUsers: number;
      salesExecutives: number;
      surveyEngineers: number;
      installers: number;
    };
  };
  leadsByStatus: Array<{ name: string; color: string; count: number }>;
  leadsBySource: Array<{ name: string; color: string; count: number }>;
  projectsByStatus: Array<{ name: string; color: string; count: number }>;
  monthlyTrend: Array<{ monthKey: string; label: string; leads: number; projects: number; revenue: number }>;
  topPerformers: Array<{
    uid: string;
    name: string;
    email: string;
    roleName: string;
    leadsCount: number;
    convertedCount: number;
    collectedRevenue: number;
  }>;
  upcomingFollowUps: Array<{
    uid: string;
    leadUid: string;
    customerName: string;
    mobileNumber: string;
    followUpDate: string;
    status: string;
    notes: string;
    assignedToName: string;
    tenantName: string;
  }>;
}

export class DashboardRepository {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async getTenantInfo(tenantUid: string): Promise<{ uid: string; name: string; type: number } | null> {
    const res = await this.pool.query(
      `SELECT uid, name, type FROM tenants WHERE uid::text = $1 AND is_deleted = 0 LIMIT 1`,
      [tenantUid],
    );
    return res.rows[0] ?? null;
  }

  async getAnalytics(authTenantUid: string, filterTenantUid?: string | null): Promise<DashboardAnalyticsResponse> {
    const currentTenant = await this.getTenantInfo(authTenantUid);
    const isHeadOffice = Number(currentTenant?.type ?? 1) === 0;
    const effectiveTenantUid = isHeadOffice ? (filterTenantUid?.trim() || null) : authTenantUid;

    const filterParams: any[] = effectiveTenantUid ? [effectiveTenantUid] : [];
    const tWhere = (alias: string) =>
      effectiveTenantUid ? `${alias}.tenant_uid::text = $1` : `EXISTS (SELECT 1 FROM tenants tx WHERE tx.uid::text = ${alias}.tenant_uid::text AND tx.is_deleted = 0)`;

    const [
      leadsAggRes,
      followUpsAggRes,
      surveysAggRes,
      quotationsAggRes,
      projectsAggRes,
      paymentsAggRes,
      subsidiesAggRes,
      teamAggRes,
      leadsByStatusRes,
      leadsBySourceRes,
      projectsByStatusRes,
      monthlyLeadsRes,
      monthlyProjectsRes,
      monthlyPaymentsRes,
      topPerformersRes,
      upcomingFollowUpsRes,
      franchisesSummaryRes,
      franchiseBreakdownRes,
    ] = await Promise.all([
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE l.is_deleted = 0)::int AS total,
          COUNT(*) FILTER (WHERE l.is_deleted = 0 AND COALESCE(ls.is_closed, 0) = 0)::int AS active,
          COUNT(*) FILTER (WHERE l.is_deleted = 0 AND COALESCE(ls.is_closed, 0) = 1)::int AS closed,
          COUNT(*) FILTER (WHERE l.is_deleted = 1)::int AS archived,
          COALESCE(SUM(COALESCE(l.system_size, 0)) FILTER (WHERE l.is_deleted = 0), 0)::float8 AS total_kw,
          COUNT(*) FILTER (WHERE l.is_deleted = 0 AND DATE_TRUNC('month', l.created_at) = DATE_TRUNC('month', CURRENT_TIMESTAMP))::int AS new_this_month
         FROM leads l
         LEFT JOIN lead_statuses ls ON l.status_uid::text = ls.uid::text
         WHERE ${tWhere("l")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE f.is_deleted = 0 AND f.is_active = 1 AND LOWER(COALESCE(f.status, '')) IN ('scheduled', 'rescheduled'))::int AS scheduled,
          COUNT(*) FILTER (WHERE f.is_deleted = 0 AND f.is_active = 1 AND LOWER(COALESCE(f.status, '')) IN ('scheduled', 'rescheduled') AND (f.follow_up_date AT TIME ZONE 'Asia/Kolkata')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date)::int AS due_today,
          COUNT(*) FILTER (WHERE f.is_deleted = 0 AND f.is_active = 1 AND LOWER(COALESCE(f.status, '')) IN ('scheduled', 'rescheduled') AND f.follow_up_date < CURRENT_TIMESTAMP AND (f.follow_up_date AT TIME ZONE 'Asia/Kolkata')::date < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date)::int AS overdue
         FROM follow_ups f
         JOIN leads l ON f.lead_uid::text = l.uid::text AND l.is_deleted = 0
         WHERE ${tWhere("f")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE s.is_deleted = 0)::int AS total,
          COUNT(*) FILTER (WHERE s.is_deleted = 0 AND s.status = 0)::int AS scheduled,
          COUNT(*) FILTER (WHERE s.is_deleted = 0 AND s.status = 1)::int AS completed,
          COUNT(*) FILTER (WHERE s.is_deleted = 0 AND s.status = 2)::int AS cancelled,
          COUNT(*) FILTER (WHERE s.is_deleted = 0 AND s.status = 3)::int AS rescheduled
         FROM site_surveys s
         WHERE ${tWhere("s")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE q.is_deleted = 0)::int AS total,
          COUNT(*) FILTER (WHERE q.is_deleted = 0 AND q.status = 0)::int AS draft,
          COUNT(*) FILTER (WHERE q.is_deleted = 0 AND q.status = 1)::int AS sent,
          COUNT(*) FILTER (WHERE q.is_deleted = 0 AND q.status = 2)::int AS approved,
          COUNT(*) FILTER (WHERE q.is_deleted = 0 AND q.status = 3)::int AS rejected,
          COUNT(*) FILTER (WHERE q.is_deleted = 0 AND q.status = 4)::int AS converted,
          COALESCE(SUM(COALESCE(q.net_customer_cost, q.grand_total, 0)) FILTER (WHERE q.is_deleted = 0), 0)::float8 AS total_value,
          COALESCE(SUM(COALESCE(q.net_customer_cost, q.grand_total, 0)) FILTER (WHERE q.is_deleted = 0 AND q.status IN (2, 4)), 0)::float8 AS approved_value,
          COALESCE(SUM(COALESCE(q.system_size, 0)) FILTER (WHERE q.is_deleted = 0 AND q.status IN (2, 4)), 0)::float8 AS total_kw
         FROM quotations q
         WHERE ${tWhere("q")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE p.is_deleted = 0)::int AS total,
          COUNT(*) FILTER (WHERE p.is_deleted = 0 AND COALESCE(ps.is_closed, 0) = 0)::int AS active,
          COUNT(*) FILTER (WHERE p.is_deleted = 0 AND COALESCE(ps.is_closed, 0) = 1)::int AS completed,
          COALESCE(SUM(COALESCE(q.system_size, l.system_size, 0)) FILTER (WHERE p.is_deleted = 0), 0)::float8 AS total_kw
         FROM projects p
         LEFT JOIN project_statuses ps ON p.project_status_uid::text = ps.uid::text
         LEFT JOIN quotations q ON p.quotation_uid::text = q.uid::text
         LEFT JOIN leads l ON p.lead_uid::text = l.uid::text
         WHERE ${tWhere("p")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COALESCE(SUM(COALESCE(pm.amount, 0)) FILTER (WHERE pm.is_deleted = 0 AND COALESCE(pm.is_active, 1) = 1), 0)::float8 AS total_collected,
          COALESCE(SUM(COALESCE(pm.amount, 0)) FILTER (WHERE pm.is_deleted = 0 AND COALESCE(pm.is_active, 1) = 1 AND DATE_TRUNC('month', pm.payment_date) = DATE_TRUNC('month', CURRENT_TIMESTAMP)), 0)::float8 AS monthly_collected,
          COUNT(*) FILTER (WHERE pm.is_deleted = 0)::int AS transactions_count,
          COUNT(*) FILTER (WHERE pm.is_deleted = 0 AND COALESCE(pm.is_active, 1) = 1)::int AS paid_count,
          0::int AS pending_count
         FROM payments pm
         JOIN leads l ON pm.lead_uid::text = l.uid::text AND l.is_deleted = 0
         WHERE ${tWhere("pm")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE st.is_deleted = 0)::int AS total,
          COUNT(*) FILTER (WHERE st.is_deleted = 0 AND COALESCE(st.portal_status, 0) = 0)::int AS not_started,
          COUNT(*) FILTER (WHERE st.is_deleted = 0 AND COALESCE(st.portal_status, 0) BETWEEN 1 AND 4)::int AS in_progress,
          COUNT(*) FILTER (WHERE st.is_deleted = 0 AND COALESCE(st.portal_status, 0) = 5)::int AS approved,
          COUNT(*) FILTER (WHERE st.is_deleted = 0 AND COALESCE(st.portal_status, 0) IN (7, 8))::int AS released,
          COALESCE(SUM(COALESCE(st.expected_subsidy_amount, 0)) FILTER (WHERE st.is_deleted = 0), 0)::float8 AS total_expected,
          COALESCE(SUM(COALESCE(st.approved_subsidy_amount, 0)) FILTER (WHERE st.is_deleted = 0), 0)::float8 AS total_approved,
          COALESCE(SUM(COALESCE(st.received_subsidy_amount, 0)) FILTER (WHERE st.is_deleted = 0), 0)::float8 AS total_received
         FROM subsidy_trackers st
         WHERE st.lead_uid IS NOT NULL
           AND EXISTS (SELECT 1 FROM leads l WHERE l.uid::text = st.lead_uid::text AND l.is_deleted = 0)
           AND ${tWhere("st")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          COUNT(*) FILTER (WHERE u.is_deleted = 0 AND COALESCE(r.name, '') != 'Master')::int AS total_users,
          COUNT(*) FILTER (WHERE u.is_deleted = 0 AND u.is_active = 1 AND COALESCE(r.name, '') != 'Master')::int AS active_users,
          COUNT(*) FILTER (WHERE u.is_deleted = 0 AND u.is_active = 1 AND COALESCE(r.can_sale, 0) = 1 AND COALESCE(r.name, '') != 'Master')::int AS sales_executives,
          COUNT(*) FILTER (WHERE u.is_deleted = 0 AND u.is_active = 1 AND COALESCE(r.can_site_survey, 0) = 1 AND COALESCE(r.name, '') != 'Master')::int AS survey_engineers,
          COUNT(*) FILTER (WHERE u.is_deleted = 0 AND u.is_active = 1 AND COALESCE(r.can_installation, 0) = 1 AND COALESCE(r.name, '') != 'Master')::int AS installers
         FROM users u
         LEFT JOIN roles r ON u.role_uid::text = r.uid::text
         WHERE ${tWhere("u")}`,
        filterParams,
      ),
      this.pool.query(
        `SELECT COALESCE(ls.name, 'Unassigned') AS name, COALESCE(ls.color, '#2F80ED') AS color, COUNT(*)::int AS count
         FROM leads l
         LEFT JOIN lead_statuses ls ON l.status_uid::text = ls.uid::text
         WHERE l.is_deleted = 0 AND ${tWhere("l")}
         GROUP BY COALESCE(ls.name, 'Unassigned'), COALESCE(ls.color, '#2F80ED'), COALESCE(ls.sort_order, 999)
         ORDER BY COALESCE(ls.sort_order, 999) ASC, count DESC`,
        filterParams,
      ),
      this.pool.query(
        `SELECT COALESCE(src.name, 'Unknown') AS name, COALESCE(src.color, '#6D35D8') AS color, COUNT(*)::int AS count
         FROM leads l
         LEFT JOIN lead_sources src ON l.lead_source_uid::text = src.uid::text
         WHERE l.is_deleted = 0 AND ${tWhere("l")}
         GROUP BY COALESCE(src.name, 'Unknown'), COALESCE(src.color, '#6D35D8')
         ORDER BY count DESC`,
        filterParams,
      ),
      this.pool.query(
        `SELECT COALESCE(ps.name, 'Unknown') AS name, COALESCE(ps.color, '#0EA5E9') AS color, COUNT(*)::int AS count
         FROM projects p
         LEFT JOIN project_statuses ps ON p.project_status_uid::text = ps.uid::text
         WHERE p.is_deleted = 0 AND ${tWhere("p")}
         GROUP BY COALESCE(ps.name, 'Unknown'), COALESCE(ps.color, '#0EA5E9'), COALESCE(ps.sort_order, 999)
         ORDER BY COALESCE(ps.sort_order, 999) ASC, count DESC`,
        filterParams,
      ),
      this.pool.query(
        `SELECT TO_CHAR(DATE_TRUNC('month', l.created_at), 'YYYY-MM') AS month_key, COUNT(*)::int AS count
         FROM leads l
         WHERE l.is_deleted = 0 AND l.created_at >= DATE_TRUNC('month', CURRENT_TIMESTAMP) - INTERVAL '5 months' AND ${tWhere("l")}
         GROUP BY 1`,
        filterParams,
      ),
      this.pool.query(
        `SELECT TO_CHAR(DATE_TRUNC('month', p.created_at), 'YYYY-MM') AS month_key, COUNT(*)::int AS count
         FROM projects p
         WHERE p.is_deleted = 0 AND p.created_at >= DATE_TRUNC('month', CURRENT_TIMESTAMP) - INTERVAL '5 months' AND ${tWhere("p")}
         GROUP BY 1`,
        filterParams,
      ),
      this.pool.query(
        `SELECT TO_CHAR(DATE_TRUNC('month', pm.payment_date), 'YYYY-MM') AS month_key, COALESCE(SUM(pm.amount), 0)::float8 AS revenue
         FROM payments pm
         JOIN leads l ON pm.lead_uid::text = l.uid::text AND l.is_deleted = 0
         WHERE pm.is_deleted = 0 AND COALESCE(pm.is_active, 1) = 1 AND pm.payment_date >= DATE_TRUNC('month', CURRENT_TIMESTAMP) - INTERVAL '5 months' AND ${tWhere("pm")}
         GROUP BY 1`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          u.uid,
          TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name,
          u.email,
          COALESCE(r.name, '') AS role_name,
          COUNT(DISTINCT l.uid) FILTER (WHERE l.is_deleted = 0)::int AS leads_count,
          COUNT(DISTINCT p.uid) FILTER (WHERE p.is_deleted = 0)::int AS converted_count,
          COALESCE(SUM(pm.amount) FILTER (WHERE pm.is_deleted = 0 AND COALESCE(pm.is_active, 1) = 1), 0)::float8 AS collected_revenue
         FROM users u
         LEFT JOIN roles r ON u.role_uid::text = r.uid::text
         LEFT JOIN leads l ON l.assigned_to::text = u.uid::text AND l.is_deleted = 0
         LEFT JOIN projects p ON p.lead_uid::text = l.uid::text AND p.is_deleted = 0
         LEFT JOIN payments pm ON pm.lead_uid::text = l.uid::text AND pm.is_deleted = 0 AND COALESCE(pm.is_active, 1) = 1
         WHERE u.is_deleted = 0 AND u.is_active = 1 AND COALESCE(r.name, '') != 'Master' AND ${tWhere("u")}
         GROUP BY u.uid, u.first_name, u.last_name, u.email, r.name
         ORDER BY collected_revenue DESC, leads_count DESC
         LIMIT 6`,
        filterParams,
      ),
      this.pool.query(
        `SELECT
          f.uid,
          f.lead_uid,
          TRIM(COALESCE(l.first_name, '') || ' ' || COALESCE(l.last_name, '')) AS customer_name,
          COALESCE(l.mobile_number, '') AS mobile_number,
          f.follow_up_date,
          f.status,
          COALESCE(f.notes, '') AS notes,
          TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS assigned_to_name,
          COALESCE(t.name, '') AS tenant_name
         FROM follow_ups f
         JOIN leads l ON f.lead_uid::text = l.uid::text AND l.is_deleted = 0
         LEFT JOIN users u ON COALESCE(f.assigned_to, l.assigned_to)::text = u.uid::text
         LEFT JOIN tenants t ON f.tenant_uid::text = t.uid::text
         WHERE f.is_deleted = 0 AND f.is_active = 1
           AND LOWER(COALESCE(f.status, '')) IN ('scheduled', 'rescheduled')
           AND ${tWhere("f")}
         ORDER BY f.follow_up_date ASC
         LIMIT 8`,
        filterParams,
      ),
      isHeadOffice
        ? this.pool.query(
            `SELECT
              COUNT(*) FILTER (WHERE type = 1 AND is_deleted = 0)::int AS total,
              COUNT(*) FILTER (WHERE type = 1 AND is_deleted = 0 AND is_active = 1)::int AS active,
              COUNT(*) FILTER (WHERE type = 1 AND is_deleted = 0 AND is_active = 0)::int AS inactive,
              COUNT(*) FILTER (WHERE type = 1 AND is_deleted = 0 AND COALESCE(onboarding_status, 0) < 2)::int AS pending_onboarding,
              COUNT(*) FILTER (WHERE type = 1 AND is_deleted = 0 AND onboarding_status = 2)::int AS approved_onboarding
             FROM tenants`,
          )
        : Promise.resolve({ rows: [] }),
      isHeadOffice
        ? this.pool.query(
            `SELECT
              t.uid,
              t.code,
              t.name,
              t.type,
              t.is_active AS "isActive",
              COALESCE(t.onboarding_status, 0) AS "onboardingStatus",
              COALESCE(fb.city, '') AS city,
              COALESCE(fb.state, '') AS state,
              COALESCE(lc.cnt, 0)::int AS "leadsCount",
              COALESCE(sc.cnt, 0)::int AS "surveysCount",
              COALESCE(qc.cnt, 0)::int AS "quotationsCount",
              COALESCE(pc.cnt, 0)::int AS "projectsCount",
              COALESCE(pc.kw, 0)::float8 AS "totalKw",
              COALESCE(pmc.collected, 0)::float8 AS "collectedRevenue",
              GREATEST(COALESCE(qc.approved_val, 0) - COALESCE(pmc.collected, 0), 0)::float8 AS "pendingAmount",
              COALESCE(stc.cnt, 0)::int AS "subsidiesCount",
              COALESCE(uc.cnt, 0)::int AS "usersCount"
             FROM tenants t
             LEFT JOIN franchise_business_details fb ON fb.tenant_uid::text = t.uid::text AND fb.is_deleted = 0
             LEFT JOIN (
               SELECT tenant_uid::text AS tuid, COUNT(*)::int AS cnt
               FROM leads WHERE is_deleted = 0 GROUP BY tenant_uid::text
             ) lc ON lc.tuid = t.uid::text
             LEFT JOIN (
               SELECT tenant_uid::text AS tuid, COUNT(*)::int AS cnt
               FROM site_surveys WHERE is_deleted = 0 GROUP BY tenant_uid::text
             ) sc ON sc.tuid = t.uid::text
             LEFT JOIN (
               SELECT tenant_uid::text AS tuid, COUNT(*)::int AS cnt,
                 COALESCE(SUM(COALESCE(net_customer_cost, grand_total, 0)) FILTER (WHERE status IN (2, 4)), 0)::float8 AS approved_val
               FROM quotations WHERE is_deleted = 0 GROUP BY tenant_uid::text
             ) qc ON qc.tuid = t.uid::text
             LEFT JOIN (
               SELECT p.tenant_uid::text AS tuid, COUNT(*)::int AS cnt,
                 COALESCE(SUM(COALESCE(q.system_size, l.system_size, 0)), 0)::float8 AS kw
               FROM projects p
               LEFT JOIN quotations q ON p.quotation_uid::text = q.uid::text
               LEFT JOIN leads l ON p.lead_uid::text = l.uid::text
               WHERE p.is_deleted = 0 GROUP BY p.tenant_uid::text
             ) pc ON pc.tuid = t.uid::text
             LEFT JOIN (
               SELECT pm.tenant_uid::text AS tuid,
                 COALESCE(SUM(pm.amount) FILTER (WHERE COALESCE(pm.is_active, 1) = 1), 0)::float8 AS collected
               FROM payments pm
               JOIN leads l ON pm.lead_uid::text = l.uid::text AND l.is_deleted = 0
               WHERE pm.is_deleted = 0 GROUP BY pm.tenant_uid::text
             ) pmc ON pmc.tuid = t.uid::text
             LEFT JOIN (
               SELECT st.tenant_uid::text AS tuid, COUNT(*)::int AS cnt
               FROM subsidy_trackers st
               JOIN leads l ON st.lead_uid::text = l.uid::text AND l.is_deleted = 0
               WHERE st.is_deleted = 0 GROUP BY st.tenant_uid::text
             ) stc ON stc.tuid = t.uid::text
             LEFT JOIN (
               SELECT u.tenant_uid::text AS tuid, COUNT(*)::int AS cnt
               FROM users u
               LEFT JOIN roles r ON u.role_uid::text = r.uid::text
               WHERE u.is_deleted = 0 AND COALESCE(r.name, '') != 'Master'
               GROUP BY u.tenant_uid::text
             ) uc ON uc.tuid = t.uid::text
             WHERE t.is_deleted = 0
             ORDER BY t.type ASC, "collectedRevenue" DESC, "leadsCount" DESC, t.name ASC`,
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const leadsRow = leadsAggRes.rows[0] ?? {};
    const followRow = followUpsAggRes.rows[0] ?? {};
    const surveysRow = surveysAggRes.rows[0] ?? {};
    const quotesRow = quotationsAggRes.rows[0] ?? {};
    const projectsRow = projectsAggRes.rows[0] ?? {};
    const paymentsRow = paymentsAggRes.rows[0] ?? {};
    const subsidiesRow = subsidiesAggRes.rows[0] ?? {};
    const teamRow = teamAggRes.rows[0] ?? {};
    const fSum = franchisesSummaryRes.rows[0] ?? null;

    const approvedQuoteVal = Number(quotesRow.approved_value ?? 0);
    const totalCollected = Number(paymentsRow.total_collected ?? 0);

    const monthLeadsMap = new Map(monthlyLeadsRes.rows.map((r: any) => [r.month_key, Number(r.count ?? 0)]));
    const monthProjectsMap = new Map(monthlyProjectsRes.rows.map((r: any) => [r.month_key, Number(r.count ?? 0)]));
    const monthPaymentsMap = new Map(monthlyPaymentsRes.rows.map((r: any) => [r.month_key, Number(r.revenue ?? 0)]));

    const monthlyTrend: DashboardAnalyticsResponse["monthlyTrend"] = [];
    const now = new Date();
    for (let offset = 5; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
      monthlyTrend.push({
        monthKey,
        label,
        leads: monthLeadsMap.get(monthKey) ?? 0,
        projects: monthProjectsMap.get(monthKey) ?? 0,
        revenue: monthPaymentsMap.get(monthKey) ?? 0,
      });
    }

    return {
      scope: {
        isHeadOffice,
        tenantUid: authTenantUid,
        tenantName: currentTenant?.name ?? "Workspace",
        selectedTenantUid: effectiveTenantUid,
      },
      franchisesSummary: fSum
        ? {
            total: Number(fSum.total ?? 0),
            active: Number(fSum.active ?? 0),
            inactive: Number(fSum.inactive ?? 0),
            pendingOnboarding: Number(fSum.pending_onboarding ?? 0),
            approvedOnboarding: Number(fSum.approved_onboarding ?? 0),
          }
        : null,
      franchiseBreakdown: franchiseBreakdownRes.rows.map((row: any) => ({
        uid: String(row.uid),
        code: String(row.code ?? ""),
        name: String(row.name ?? ""),
        type: Number(row.type ?? 1),
        isActive: Number(row.isActive ?? 1),
        onboardingStatus: Number(row.onboardingStatus ?? 0),
        city: String(row.city ?? ""),
        state: String(row.state ?? ""),
        leadsCount: Number(row.leadsCount ?? 0),
        surveysCount: Number(row.surveysCount ?? 0),
        quotationsCount: Number(row.quotationsCount ?? 0),
        projectsCount: Number(row.projectsCount ?? 0),
        totalKw: Number(row.totalKw ?? 0),
        collectedRevenue: Number(row.collectedRevenue ?? 0),
        pendingAmount: Number(row.pendingAmount ?? 0),
        subsidiesCount: Number(row.subsidiesCount ?? 0),
        usersCount: Number(row.usersCount ?? 0),
      })),
      overview: {
        leads: {
          total: Number(leadsRow.total ?? 0),
          active: Number(leadsRow.active ?? 0),
          closed: Number(leadsRow.closed ?? 0),
          archived: Number(leadsRow.archived ?? 0),
          totalSystemKw: Number(leadsRow.total_kw ?? 0),
          newThisMonth: Number(leadsRow.new_this_month ?? 0),
          followUpsScheduled: Number(followRow.scheduled ?? 0),
          followUpsDueToday: Number(followRow.due_today ?? 0),
          followUpsOverdue: Number(followRow.overdue ?? 0),
        },
        surveys: {
          total: Number(surveysRow.total ?? 0),
          scheduled: Number(surveysRow.scheduled ?? 0),
          completed: Number(surveysRow.completed ?? 0),
          cancelled: Number(surveysRow.cancelled ?? 0),
          rescheduled: Number(surveysRow.rescheduled ?? 0),
        },
        quotations: {
          total: Number(quotesRow.total ?? 0),
          draft: Number(quotesRow.draft ?? 0),
          sent: Number(quotesRow.sent ?? 0),
          approved: Number(quotesRow.approved ?? 0),
          rejected: Number(quotesRow.rejected ?? 0),
          converted: Number(quotesRow.converted ?? 0),
          totalValue: Number(quotesRow.total_value ?? 0),
          approvedValue: approvedQuoteVal,
          totalKw: Number(quotesRow.total_kw ?? 0),
        },
        projects: {
          total: Number(projectsRow.total ?? 0),
          active: Number(projectsRow.active ?? 0),
          completed: Number(projectsRow.completed ?? 0),
          totalKw: Number(projectsRow.total_kw ?? 0),
        },
        payments: {
          totalCollected,
          monthlyCollected: Number(paymentsRow.monthly_collected ?? 0),
          totalContractValue: approvedQuoteVal,
          pendingReceivable: Math.max(approvedQuoteVal - totalCollected, 0),
          transactionsCount: Number(paymentsRow.transactions_count ?? 0),
          paidCount: Number(paymentsRow.paid_count ?? 0),
          pendingCount: Number(paymentsRow.pending_count ?? 0),
        },
        subsidies: {
          total: Number(subsidiesRow.total ?? 0),
          notStarted: Number(subsidiesRow.not_started ?? 0),
          inProgress: Number(subsidiesRow.in_progress ?? 0),
          approved: Number(subsidiesRow.approved ?? 0),
          released: Number(subsidiesRow.released ?? 0),
          totalExpected: Number(subsidiesRow.total_expected ?? 0),
          totalApproved: Number(subsidiesRow.total_approved ?? 0),
          totalReceived: Number(subsidiesRow.total_received ?? 0),
        },
        team: {
          totalUsers: Number(teamRow.total_users ?? 0),
          activeUsers: Number(teamRow.active_users ?? 0),
          salesExecutives: Number(teamRow.sales_executives ?? 0),
          surveyEngineers: Number(teamRow.survey_engineers ?? 0),
          installers: Number(teamRow.installers ?? 0),
        },
      },
      leadsByStatus: leadsByStatusRes.rows.map((r: any) => ({
        name: String(r.name),
        color: String(r.color || "#2F80ED"),
        count: Number(r.count ?? 0),
      })),
      leadsBySource: leadsBySourceRes.rows.map((r: any) => ({
        name: String(r.name),
        color: String(r.color || "#6D35D8"),
        count: Number(r.count ?? 0),
      })),
      projectsByStatus: projectsByStatusRes.rows.map((r: any) => ({
        name: String(r.name),
        color: String(r.color || "#0EA5E9"),
        count: Number(r.count ?? 0),
      })),
      monthlyTrend,
      topPerformers: topPerformersRes.rows.map((r: any) => ({
        uid: String(r.uid),
        name: String(r.name || r.email || "User"),
        email: String(r.email || ""),
        roleName: String(r.role_name || ""),
        leadsCount: Number(r.leads_count ?? 0),
        convertedCount: Number(r.converted_count ?? 0),
        collectedRevenue: Number(r.collected_revenue ?? 0),
      })),
      upcomingFollowUps: upcomingFollowUpsRes.rows.map((r: any) => ({
        uid: String(r.uid),
        leadUid: String(r.lead_uid),
        customerName: String(r.customer_name || "Customer"),
        mobileNumber: String(r.mobile_number || ""),
        followUpDate: r.follow_up_date instanceof Date ? r.follow_up_date.toISOString() : String(r.follow_up_date || ""),
        status: String(r.status || "scheduled"),
        notes: String(r.notes || ""),
        assignedToName: String(r.assigned_to_name || "Unassigned"),
        tenantName: String(r.tenant_name || ""),
      })),
    };
  }
}
