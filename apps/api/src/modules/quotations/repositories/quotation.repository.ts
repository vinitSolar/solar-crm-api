import type { Pool, PoolClient } from "pg";
import pool from "@packages/connection.js";
import { v4 as uuidv4 } from "uuid";
import type { 
    IQuotation, 
    IQuotationItem, 
    IQuotationScopeOfWorkItem, 
    IQuotationTermsConditionsItem 
} from "../interfaces/quotation.interface.js";

export class QuotationRepository {
    private readonly pool: Pool;

    constructor() {
        this.pool = pool;
    }

    async getPoolClient(): Promise<PoolClient> {
        return await this.pool.connect();
    }

    async getLastQuotationNumberForDate(client: PoolClient, dateStr: string): Promise<string | null> {
        const query = `
            SELECT quotation_number 
            FROM quotations 
            WHERE quotation_number LIKE $1 
            ORDER BY quotation_number DESC 
            LIMIT 1 
            FOR UPDATE
        `;
        const result = await client.query(query, [`QT-${dateStr}%`]);
        return result.rows.length > 0 ? result.rows[0].quotation_number : null;
    }

    async create(client: PoolClient, tenantUid: string, data: {
        leadUid: string;
        packageUid?: string;
        subtotal: number;
        gstAmount: number;
        grandTotal: number;
        discount: number;
        subsidyData?: any[];
        netCustomerCost: number;
        quotationNumber: string;
        systemSize: number;
        validTill: string;
        status?: number;
        notes?: string | null;
        extra?: any | null;
    }, createdBy: string): Promise<IQuotation> {
        const uid = uuidv4();
        const query = `
            INSERT INTO quotations 
            (uid, tenant_uid, lead_uid, package_uid, subtotal, gst_amount, grand_total, discount, subsidy_data, net_customer_cost, quotation_number, system_size, valid_till, status, notes, extra, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
            RETURNING *
        `;
        const values = [
            uid,
            tenantUid,
            data.leadUid,
            data.packageUid ?? null,
            data.subtotal,
            data.gstAmount,
            data.grandTotal,
            data.discount,
            JSON.stringify(data.subsidyData ?? []),
            data.netCustomerCost,
            data.quotationNumber,
            data.systemSize,
            data.validTill,
            data.status ?? 0,
            data.notes ?? null,
            data.extra !== undefined && data.extra !== null ? JSON.stringify(data.extra) : null,
            createdBy,
            createdBy
        ];
        const result = await client.query(query, values);
        return this.mapQuotationToCamelCase(result.rows[0]);
    }

    async deactivateOtherQuotations(tenantUid: string, leadUid: string, currentQuotationUid: string, updatedBy: string): Promise<void> {
        const query = `
            UPDATE quotations 
            SET is_active = 0, updated_by = $1, updated_at = NOW() 
            WHERE tenant_uid = $2 AND lead_uid = $3 AND uid != $4 AND is_active = 1 AND is_deleted = 0
        `;
        await this.pool.query(query, [updatedBy, tenantUid, leadUid, currentQuotationUid]);
    }

    async createItem(client: PoolClient, quotationUid: string, data: {
        productUid: string;
        productName: string;
        brandName: string;
        unitName: string;
        quantity: number;
        pricePerUnit: number;
        gstPercentage: number;
        lineTotal: number;
        description?: string | null;
        isExtra?: number;
    }, createdBy: string): Promise<IQuotationItem> {
        const uid = uuidv4();
        const query = `
            INSERT INTO quotation_items 
            (uid, quotation_uid, product_uid, product_name, brand_name, unit_name, quantity, price_per_unit, gst_percentage, line_total, description, is_extra, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
            RETURNING *
        `;
        const values = [
            uid,
            quotationUid,
            data.productUid,
            data.productName,
            data.brandName,
            data.unitName,
            data.quantity,
            data.pricePerUnit,
            data.gstPercentage,
            data.lineTotal,
            data.description ?? null,
            data.isExtra ?? 0,
            createdBy,
            createdBy
        ];
        const result = await client.query(query, values);
        return this.mapItemToCamelCase(result.rows[0]);
    }

    async createScopeOfWorkItem(client: PoolClient, quotationUid: string, data: {
        scopeOfWorkUid: string | null;
        title: string;
        value: string;
        sortOrder: number;
        isExtra?: boolean | undefined;
    }, createdBy: string): Promise<IQuotationScopeOfWorkItem> {
        const uid = uuidv4();
        const query = `
            INSERT INTO quotation_scope_of_work_items 
            (uid, quotation_uid, scope_of_work_uid, title, value, sort_order, is_extra, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING *
        `;
        const values = [
            uid,
            quotationUid,
            data.scopeOfWorkUid,
            data.title,
            data.value,
            data.sortOrder,
            data.isExtra ? 1 : 0,
            createdBy,
            createdBy
        ];
        const result = await client.query(query, values);
        return this.mapScopeOfWorkToCamelCase(result.rows[0]);
    }

    async createTermsConditionsItem(client: PoolClient, quotationUid: string, data: {
        title: string;
        description: string[];
        sortOrder: number;
    }, createdBy: string): Promise<IQuotationTermsConditionsItem> {
        const uid = uuidv4();
        const query = `
            INSERT INTO quotation_terms_conditions_items 
            (uid, quotation_uid, title, description, sort_order, created_by, updated_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING *
        `;
        const values = [
            uid,
            quotationUid,
            data.title,
            data.description,
            data.sortOrder,
            createdBy,
            createdBy
        ];
        const result = await client.query(query, values);
        return this.mapTermsConditionsToCamelCase(result.rows[0]);
    }

    async findByUid(tenantUid: string, uid: string): Promise<IQuotation | null> {
        const query = `
            SELECT q.*,
                   COALESCE(NULLIF(TRIM(CONCAT(uc.first_name, ' ', uc.last_name)), ''), uc.email, q.created_by) AS creator_name,
                   uc.email AS creator_email,
                   COALESCE(NULLIF(TRIM(CONCAT(uu.first_name, ' ', uu.last_name)), ''), uu.email, q.updated_by) AS updater_name
            FROM quotations q
            LEFT JOIN users uc ON q.created_by = uc.uid
            LEFT JOIN users uu ON q.updated_by = uu.uid
            WHERE q.tenant_uid = $1 AND q.uid = $2 AND q.is_deleted = 0
        `;
        const result = await this.pool.query(query, [tenantUid, uid]);
        return result.rows.length > 0 ? this.mapQuotationToCamelCase(result.rows[0]) : null;
    }

    async findItemsByQuotationUid(quotationUid: string): Promise<IQuotationItem[]> {
        const query = `
            SELECT 
                qi.*,
                c.name AS category_name,
                c.uid AS category_uid,
                c.image AS category_image,
                c.terms_and_conditions AS category_terms_and_conditions,
                p.capacity,
                p.capacity_unit,
                p.warranty,
                p.model_number
            FROM quotation_items qi
            LEFT JOIN products p ON p.uid::text = qi.product_uid::text
            LEFT JOIN product_categories c ON c.uid::text = p.category_uid::text
            WHERE qi.quotation_uid = $1 AND qi.is_deleted = 0 
            ORDER BY qi.created_at ASC
        `;
        const result = await this.pool.query(query, [quotationUid]);
        return result.rows.map(row => this.mapItemToCamelCase(row));
    }

    async findPackagePricingDetails(packageUid: string): Promise<{
        uid: string;
        name: string;
        description: string | null;
        gst: number | null;
        recommendedPrice: number;
    } | null> {
        const query = `
            SELECT uid, name, description, gst, recomended_price
            FROM packages
            WHERE uid = $1
            LIMIT 1
        `;
        const result = await this.pool.query(query, [packageUid]);
        if (result.rows.length === 0) return null;
        const row = result.rows[0];
        return {
            uid: row.uid,
            name: row.name,
            description: row.description ?? null,
            gst: row.gst !== null && row.gst !== undefined ? Number(row.gst) : null,
            recommendedPrice: row.recomended_price !== null && row.recomended_price !== undefined ? Number(row.recomended_price) : 0
        };
    }

    async findProductsByPackageUid(packageUid: string): Promise<IQuotationItem[]> {
        const query = `
            SELECT 
                pp.uid,
                pp.package_uid AS quotation_uid,
                pp.product_uid,
                p.name AS product_name,
                COALESCE(b.name, 'Generic') AS brand_name,
                COALESCE(u.name, 'Units') AS unit_name,
                pp.quantity,
                COALESCE(pp.unit_price_snapshot, p.price_per_unit, 0) AS price_per_unit,
                COALESCE(p.gst_percentage, 0) AS gst_percentage,
                (pp.quantity * COALESCE(pp.unit_price_snapshot, p.price_per_unit, 0)) AS line_total,
                pp.remarks AS description,
                0 AS is_extra,
                1 AS is_active,
                0 AS is_deleted,
                pp.created_at,
                pp.updated_at,
                NULL AS deleted_at,
                pp.created_by,
                pp.updated_by,
                pp.deleted_by,
                c.name AS category_name,
                c.uid AS category_uid,
                c.image AS category_image,
                c.terms_and_conditions AS category_terms_and_conditions,
                p.capacity,
                p.capacity_unit,
                p.warranty,
                p.model_number
            FROM package_products pp
            JOIN products p ON p.uid::text = pp.product_uid::text
            LEFT JOIN product_categories c ON c.uid::text = p.category_uid::text
            LEFT JOIN product_brands b ON b.uid::text = p.brand_uid::text
            LEFT JOIN product_units u ON u.uid::text = p.unit_uid::text
            WHERE pp.package_uid = $1 AND pp.is_deleted = false AND p.is_deleted = 0
            ORDER BY pp.created_at ASC
        `;
        const result = await this.pool.query(query, [packageUid]);
        return result.rows.map(row => this.mapItemToCamelCase(row));
    }

    async findScopeOfWorkByPackageUid(packageUid: string): Promise<Array<{ title: string; value: string; sortOrder?: number; scopeOfWorkUid?: string }>> {
        const query = `
            SELECT uid, scope_of_work_uid, title, value, sort_order 
            FROM package_scope_of_work_items 
            WHERE package_uid = $1 AND is_deleted = false
            ORDER BY sort_order ASC, created_at ASC
        `;
        const result = await this.pool.query(query, [packageUid]);
        return result.rows.map(row => ({
            scopeOfWorkUid: row.scope_of_work_uid,
            title: row.title,
            value: row.value,
            sortOrder: row.sort_order
        }));
    }

    async findScopeOfWorkByQuotationUid(quotationUid: string): Promise<IQuotationScopeOfWorkItem[]> {
        const query = `
            SELECT * FROM quotation_scope_of_work_items 
            WHERE quotation_uid = $1 AND is_deleted = 0 
            ORDER BY sort_order ASC, created_at ASC
        `;
        const result = await this.pool.query(query, [quotationUid]);
        return result.rows.map(row => this.mapScopeOfWorkToCamelCase(row));
    }

    async findTermsConditionsByQuotationUid(quotationUid: string): Promise<IQuotationTermsConditionsItem[]> {
        const query = `
            SELECT * FROM quotation_terms_conditions_items 
            WHERE quotation_uid = $1 AND is_deleted = 0 
            ORDER BY sort_order ASC, created_at ASC
        `;
        const result = await this.pool.query(query, [quotationUid]);
        return result.rows.map(row => this.mapTermsConditionsToCamelCase(row));
    }

    async update(client: PoolClient, tenantUid: string, uid: string, data: {
        leadUid?: string;
        packageUid?: string;
        subtotal?: number;
        gstAmount?: number;
        grandTotal?: number;
        discount?: number;
        subsidyData?: any[];
        netCustomerCost?: number;
        systemSize?: number;
        validTill?: string;
        status?: number;
        notes?: string | null;
        extra?: any | null;
    }, updatedBy: string): Promise<IQuotation | null> {
        const setClauses: string[] = [];
        const values: any[] = [];
        let paramIndex = 1;

        const addField = (field: string, value: any) => {
            if (value !== undefined) {
                setClauses.push(`${field} = $${paramIndex}`);
                values.push(value);
                paramIndex++;
            }
        };

        addField("lead_uid", data.leadUid);
        addField("package_uid", data.packageUid);
        addField("subtotal", data.subtotal);
        addField("gst_amount", data.gstAmount);
        addField("grand_total", data.grandTotal);
        addField("discount", data.discount);
        if (data.subsidyData !== undefined) addField("subsidy_data", JSON.stringify(data.subsidyData));
        addField("net_customer_cost", data.netCustomerCost);
        if (data.extra !== undefined) addField("extra", data.extra !== null ? JSON.stringify(data.extra) : null);
        addField("system_size", data.systemSize);
        addField("valid_till", data.validTill);
        addField("status", data.status);
        addField("notes", data.notes);

        if (setClauses.length === 0) {
            const current = await client.query(`SELECT * FROM quotations WHERE tenant_uid = $1 AND uid = $2 AND is_deleted = 0`, [tenantUid, uid]);
            return current.rows.length > 0 ? this.mapQuotationToCamelCase(current.rows[0]) : null;
        }

        setClauses.push(`updated_by = $${paramIndex}`);
        values.push(updatedBy);
        paramIndex++;

        setClauses.push(`updated_at = CURRENT_TIMESTAMP`);

        const query = `
            UPDATE quotations 
            SET ${setClauses.join(", ")} 
            WHERE tenant_uid = $${paramIndex} AND uid = $${paramIndex + 1} AND is_deleted = 0 
            RETURNING *
        `;
        values.push(tenantUid, uid);

        const result = await client.query(query, values);
        return result.rows.length > 0 ? this.mapQuotationToCamelCase(result.rows[0]) : null;
    }

    async deleteItemsByQuotationUid(client: PoolClient, quotationUid: string): Promise<void> {
        await client.query(`DELETE FROM quotation_items WHERE quotation_uid = $1`, [quotationUid]);
    }

    async deleteScopeOfWorkItemsByQuotationUid(client: PoolClient, quotationUid: string): Promise<void> {
        await client.query(`DELETE FROM quotation_scope_of_work_items WHERE quotation_uid = $1`, [quotationUid]);
    }

    async deleteTermsConditionsItemsByQuotationUid(client: PoolClient, quotationUid: string): Promise<void> {
        await client.query(`DELETE FROM quotation_terms_conditions_items WHERE quotation_uid = $1`, [quotationUid]);
    }

    async softDelete(tenantUid: string, uid: string, deletedBy: string): Promise<boolean> {
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");

            // Soft delete parent quotation
            const parentResult = await client.query(`
                UPDATE quotations 
                SET is_deleted = 1, deleted_by = $1, deleted_at = CURRENT_TIMESTAMP, is_active = 0 
                WHERE tenant_uid = $2 AND uid = $3 AND is_deleted = 0 
                RETURNING uid
            `, [deletedBy, tenantUid, uid]);

            if (parentResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return false;
            }

            // Soft delete related snapshots
            await client.query(`UPDATE quotation_items SET is_deleted = 1, deleted_by = $1, deleted_at = CURRENT_TIMESTAMP, is_active = 0 WHERE quotation_uid = $2`, [deletedBy, uid]);
            await client.query(`UPDATE quotation_scope_of_work_items SET is_deleted = 1, deleted_by = $1, deleted_at = CURRENT_TIMESTAMP, is_active = 0 WHERE quotation_uid = $2`, [deletedBy, uid]);
            await client.query(`UPDATE quotation_terms_conditions_items SET is_deleted = 1, deleted_by = $1, deleted_at = CURRENT_TIMESTAMP, is_active = 0 WHERE quotation_uid = $2`, [deletedBy, uid]);

            await client.query("COMMIT");
            return true;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async restore(tenantUid: string, uid: string, updatedBy: string): Promise<boolean> {
        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");

            const parentResult = await client.query(`
                UPDATE quotations 
                SET is_deleted = 0, deleted_by = NULL, deleted_at = NULL, is_active = 1, updated_by = $1, updated_at = CURRENT_TIMESTAMP 
                WHERE tenant_uid = $2 AND uid = $3 AND is_deleted = 1 
                RETURNING uid
            `, [updatedBy, tenantUid, uid]);

            if (parentResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return false;
            }

            // Restore related snapshots
            await client.query(`UPDATE quotation_items SET is_deleted = 0, deleted_by = NULL, deleted_at = NULL, is_active = 1, updated_by = $1, updated_at = CURRENT_TIMESTAMP WHERE quotation_uid = $2`, [updatedBy, uid]);
            await client.query(`UPDATE quotation_scope_of_work_items SET is_deleted = 0, deleted_by = NULL, deleted_at = NULL, is_active = 1, updated_by = $1, updated_at = CURRENT_TIMESTAMP WHERE quotation_uid = $2`, [updatedBy, uid]);
            await client.query(`UPDATE quotation_terms_conditions_items SET is_deleted = 0, deleted_by = NULL, deleted_at = NULL, is_active = 1, updated_by = $1, updated_at = CURRENT_TIMESTAMP WHERE quotation_uid = $2`, [updatedBy, uid]);

            await client.query("COMMIT");
            return true;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async list(
        tenantUid: string,
        page: number,
        limit: number,
        search?: string,
        status: "active" | "deleted" | "all" = "active",
        leadUid?: string
    ): Promise<{ data: IQuotation[]; total: number }> {
        const offset = (page - 1) * limit;
        const values: any[] = [tenantUid];
        let paramIndex = 2;

        let whereClause = "WHERE q.tenant_uid = $1";

        if (status !== "all") {
            whereClause += ` AND q.is_deleted = ${status === "deleted" ? 1 : 0}`;
            if (status === "active") {
                whereClause += ` AND q.is_active = 1`;
            }
        }

        if (search) {
            whereClause += ` AND (LOWER(q.quotation_number) LIKE $${paramIndex} OR LOWER(q.notes) LIKE $${paramIndex})`;
            values.push(`%${search.toLowerCase()}%`);
            paramIndex++;
        }

        if (leadUid) {
            whereClause += ` AND q.lead_uid = $${paramIndex}`;
            values.push(leadUid);
            paramIndex++;
        }

        const countQuery = `SELECT COUNT(*) as total FROM quotations q ${whereClause}`;
        const dataQuery = `
            SELECT q.*,
                   COALESCE(TRIM(CONCAT(uc.first_name, ' ', uc.last_name)), q.created_by) AS creator_name,
                   COALESCE(TRIM(CONCAT(uu.first_name, ' ', uu.last_name)), q.updated_by) AS updater_name
            FROM quotations q
            LEFT JOIN users uc ON q.created_by = uc.uid
            LEFT JOIN users uu ON q.updated_by = uu.uid
            ${whereClause} 
            ORDER BY q.created_at DESC 
            LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
        `;

        const [countResult, dataResult] = await Promise.all([
            this.pool.query(countQuery, values.slice(0, paramIndex - 1)),
            this.pool.query(dataQuery, [...values, limit, offset]),
        ]);

        return {
            data: dataResult.rows.map(row => this.mapQuotationToCamelCase(row)),
            total: parseInt(countResult.rows[0]?.total || "0", 10),
        };
    }

    async findAllActive(tenantUid: string): Promise<IQuotation[]> {
        const query = `
            SELECT * FROM quotations 
            WHERE tenant_uid = $1 AND is_deleted = 0 AND is_active = 1 
            ORDER BY created_at DESC
        `;
        const result = await this.pool.query(query, [tenantUid]);
        return result.rows.map(row => this.mapQuotationToCamelCase(row));
    }

    // Joint query to resolve catalog product details with brand & unit names
    async getCatalogProductDetails(productUid: string): Promise<{
        productUid: string;
        name: string;
        brandName: string;
        unitName: string;
        pricePerUnit: number;
        gstPercentage: number;
    } | null> {
        const query = `
            SELECT 
                p.uid AS "productUid",
                p.name AS "name",
                pb.name AS "brandName",
                pu.name AS "unitName",
                p.price_per_unit AS "pricePerUnit",
                p.gst_percentage AS "gstPercentage"
            FROM products p
            LEFT JOIN product_brands pb ON p.brand_uid = pb.uid
            LEFT JOIN product_units pu ON p.unit_uid = pu.uid
            WHERE p.uid = $1 AND p.is_deleted = 0
        `;
        const result = await this.pool.query(query, [productUid]);
        if (result.rows.length === 0) return null;
        const row = result.rows[0];
        return {
            productUid: row.productUid,
            name: row.name,
            brandName: row.brandName || "Generic",
            unitName: row.unitName || "Units",
            pricePerUnit: Number(row.pricePerUnit),
            gstPercentage: Number(row.gstPercentage)
        };
    }

    // Bulk query to resolve multiple catalog product details
    async getCatalogProductsDetails(productUids: string[]): Promise<{
        productUid: string;
        name: string;
        brandName: string;
        unitName: string;
        pricePerUnit: number;
        gstPercentage: number;
    }[]> {
        if (productUids.length === 0) return [];
        const query = `
            SELECT 
                p.uid AS "productUid",
                p.name AS "name",
                pb.name AS "brandName",
                pu.name AS "unitName",
                p.price_per_unit AS "pricePerUnit",
                p.gst_percentage AS "gstPercentage"
            FROM products p
            LEFT JOIN product_brands pb ON p.brand_uid = pb.uid
            LEFT JOIN product_units pu ON p.unit_uid = pu.uid
            WHERE p.uid = ANY($1) AND p.is_deleted = 0
        `;
        const result = await this.pool.query(query, [productUids]);
        return result.rows.map(row => ({
            productUid: row.productUid,
            name: row.name,
            brandName: row.brandName || "Generic",
            unitName: row.unitName || "Units",
            pricePerUnit: Number(row.pricePerUnit),
            gstPercentage: Number(row.gstPercentage)
        }));
    }

    // Lead exist check helper
    async leadExists(tenantUid: string, leadUid: string): Promise<boolean> {
        const query = `SELECT 1 FROM leads WHERE tenant_uid = $1 AND uid = $2 AND is_deleted = 0`;
        const result = await this.pool.query(query, [tenantUid, leadUid]);
        return result.rows.length > 0;
    }

    async updatePdfInfo(uid: string, pdfPath: string, updatedBy: string): Promise<void> {
        const query = `
            UPDATE quotations
            SET pdf_path = $1, updated_by = $2, updated_at = CURRENT_TIMESTAMP
            WHERE uid = $3
        `;
        await this.pool.query(query, [pdfPath, updatedBy, uid]);
    }

    async updateSnapshotData(uid: string, snapshotData: string): Promise<void> {
        const query = `
            UPDATE quotations
            SET snapshot_data = $1, updated_at = CURRENT_TIMESTAMP
            WHERE uid = $2
        `;
        await this.pool.query(query, [snapshotData, uid]);
    }

    async getFranchiseDetails(tenantUid: string): Promise<{
        code: string;
        name: string;
        logo: string | null;
        email: string | null;
        mobile: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
        pinCode: string | null;
    } | null> {
        const query = `
            SELECT 
                t.code,
                t.name AS tenant_name,
                t.logo,
                COALESCE(t.email, fo.email) AS email,
                COALESCE(NULLIF(TRIM(t.mobile), ''), NULLIF(TRIM(fo.mobile_number), ''), NULLIF(TRIM(fo.alternate_number), '')) AS mobile,
                fb.business_name,
                fb.business_address,
                fb.city,
                fb.state,
                fb.pin_code
            FROM tenants t
            LEFT JOIN franchise_business_details fb ON t.uid = fb.tenant_uid AND fb.is_deleted = 0
            LEFT JOIN franchise_owner_details fo ON t.uid = fo.tenant_uid AND fo.is_deleted = 0
            WHERE t.uid = $1 AND t.is_deleted = 0
            LIMIT 1
        `;
        const result = await this.pool.query(query, [tenantUid]);
        if (result.rows.length === 0) return null;
        const row = result.rows[0];
        return {
            code: row.code,
            name: row.business_name || row.tenant_name,
            logo: row.logo || null,
            email: row.email || null,
            mobile: row.mobile || null,
            address: row.business_address || null,
            city: row.city || null,
            state: row.state || null,
            pinCode: row.pin_code || null
        };
    }

    async getLeadDetails(tenantUid: string, leadUid: string): Promise<{
        uid: string;
        leadNumber: string | null;
        firstName: string;
        lastName: string | null;
        mobileNumber: string;
        email: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
        pinCode: string | null;
        systemSize: number | null;
        category?: number | null;
        notifyWithEmail: number;
        notifyWithWhatsapp: number;
    } | null> {
        const query = `
            SELECT uid, lead_number, first_name, last_name, mobile_number, email, address, city, state, pin_code, system_size, category,
                   COALESCE(notify_with_email, 0) AS notify_with_email,
                   COALESCE(notify_with_whatsapp, 0) AS notify_with_whatsapp
            FROM leads
            WHERE tenant_uid = $1 AND uid = $2 AND is_deleted = 0
            LIMIT 1
        `;
        const result = await this.pool.query(query, [tenantUid, leadUid]);
        if (result.rows.length === 0) return null;
        const row = result.rows[0];
        return {
            uid: row.uid,
            leadNumber: row.lead_number,
            firstName: row.first_name,
            lastName: row.last_name,
            mobileNumber: row.mobile_number,
            email: row.email,
            address: row.address,
            city: row.city,
            state: row.state,
            pinCode: row.pin_code,
            systemSize: row.system_size ? Number(row.system_size) : null,
            category: row.category !== null && row.category !== undefined ? Number(row.category) : 1,
            notifyWithEmail: Number(row.notify_with_email ?? 0),
            notifyWithWhatsapp: Number(row.notify_with_whatsapp ?? 0)
        };
    }

    async getActiveSubsidyRulesForState(state: string | null): Promise<Array<{
        uid: string;
        schemeName: string | null;
        stateUid: string | null;
        stateName: string | null;
        subsidyPerKw: number;
        maximumSubsidyAmount: number;
        calculationType: string | null;
        calculationConfig: any;
        categories: number[];
        categoryRates: any;
    }>> {
        const query = `
            SELECT ssr.uid, ssr.scheme_name, ssr.state_uid, s.name as state_name,
                   ssr.subsidy_per_kw, ssr.maximum_subsidy_amount,
                   ssr.calculation_type, ssr.calculation_config,
                   ssr.categories, ssr.category_rates
            FROM state_subsidy_rules ssr
            LEFT JOIN states s ON s.uid::text = ssr.state_uid::text
            WHERE (
                ssr.state_uid IS NULL 
                OR ssr.state_uid = 'All' 
                OR ($1::text IS NOT NULL AND LOWER(COALESCE(ssr.state_uid::text, '')) = LOWER($1))
                OR ($1::text IS NOT NULL AND LOWER(COALESCE(s.name, '')) = LOWER($1))
                OR ($1::text IS NOT NULL AND LOWER(COALESCE(ssr.scheme_name, '')) LIKE '%' || LOWER($1) || '%')
            )
            AND ssr.is_active = 1 AND ssr.is_deleted = 0
            ORDER BY CASE WHEN ssr.state_uid IS NULL OR ssr.state_uid = 'All' THEN 0 ELSE 1 END
        `;
        const result = await this.pool.query(query, [state || null]);
        return result.rows.map(row => ({
            uid: row.uid,
            schemeName: row.scheme_name,
            stateUid: row.state_uid,
            stateName: row.state_name,
            subsidyPerKw: Number(row.subsidy_per_kw),
            maximumSubsidyAmount: Number(row.maximum_subsidy_amount),
            calculationType: row.calculation_type,
            calculationConfig: typeof row.calculation_config === "string" ? JSON.parse(row.calculation_config) : (row.calculation_config || {}),
            categories: row.categories || [1, 2, 3, 4],
            categoryRates: typeof row.category_rates === "string" ? JSON.parse(row.category_rates) : (row.category_rates || [])
        }));
    }

    async getStateSubsidyRule(state: string): Promise<{
        subsidyPerKw: number;
        maximumSubsidyAmount: number;
    } | null> {
        const query = `
            SELECT ssr.subsidy_per_kw, ssr.maximum_subsidy_amount
            FROM state_subsidy_rules ssr
            LEFT JOIN states s ON s.uid::text = ssr.state_uid::text
            WHERE (LOWER(s.name) = LOWER($1) OR ssr.state_uid IS NULL OR ssr.state_uid = 'All')
              AND ssr.is_active = 1 AND ssr.is_deleted = 0
            ORDER BY CASE WHEN ssr.state_uid IS NOT NULL AND ssr.state_uid != 'All' THEN 0 ELSE 1 END
            LIMIT 1
        `;
        const result = await this.pool.query(query, [state]);
        if (result.rows.length === 0) return null;
        return {
            subsidyPerKw: Number(result.rows[0].subsidy_per_kw),
            maximumSubsidyAmount: Number(result.rows[0].maximum_subsidy_amount)
        };
    }

    private mapQuotationToCamelCase(row: any): IQuotation {
        return {
            id: row.id,
            uid: row.uid,
            tenantUid: row.tenant_uid,
            leadUid: row.lead_uid,
            packageUid: row.package_uid,
            quotationNumber: row.quotation_number,
            systemSize: Number(row.system_size),
            subtotal: Number(row.subtotal || 0),
            gstAmount: Number(row.gst_amount || 0),
            grandTotal: Number(row.grand_total || 0),
            discount: Number(row.discount || 0),
            subsidyData: typeof row.subsidy_data === "string" ? JSON.parse(row.subsidy_data) : (row.subsidy_data || []),
            netCustomerCost: Number(row.net_customer_cost || 0),
            extra: typeof row.extra === "string" ? JSON.parse(row.extra) : (row.extra || null),
            validTill: row.valid_till,
            status: row.status,
            notes: row.notes,
            pdfUrl: row.pdf_url || null,
            pdfPath: row.pdf_path || null,
            isActive: row.is_active,
            isDeleted: row.is_deleted,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            deletedAt: row.deleted_at,
            createdBy: row.created_by,
            updatedBy: row.updated_by,
            deletedBy: row.deleted_by,
            createdByName: row.creator_name || null,
            updatedByName: row.updater_name || null
        };
    }

    private mapItemToCamelCase(row: any): IQuotationItem {
        return {
            id: row.id,
            uid: row.uid,
            quotationUid: row.quotation_uid,
            productUid: row.product_uid,
            productName: row.product_name,
            brandName: row.brand_name,
            unitName: row.unit_name,
            quantity: Number(row.quantity),
            pricePerUnit: Number(row.price_per_unit),
            gstPercentage: Number(row.gst_percentage),
            lineTotal: Number(row.line_total),
            description: row.description,
            isExtra: row.is_extra ? Number(row.is_extra) : 0,
            isActive: row.is_active,
            isDeleted: row.is_deleted,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            deletedAt: row.deleted_at,
            createdBy: row.created_by,
            updatedBy: row.updated_by,
            deletedBy: row.deleted_by,
            categoryName: row.category_name || null,
            categoryUid: row.category_uid || null,
            categoryImage: row.category_image || null,
            categoryTermsAndConditions: row.category_terms_and_conditions || null,
            capacity: row.capacity || null,
            capacityUnit: row.capacity_unit || null,
            warranty: row.warranty || null,
            modelNumber: row.model_number || null
        };
    }

    private mapScopeOfWorkToCamelCase(row: any): IQuotationScopeOfWorkItem {
        return {
            id: row.id,
            uid: row.uid,
            quotationUid: row.quotation_uid,
            scopeOfWorkUid: row.scope_of_work_uid || null,
            title: row.title,
            value: row.value,
            sortOrder: row.sort_order,
            isExtra: row.is_extra ? Number(row.is_extra) : 0,
            isActive: row.is_active,
            isDeleted: row.is_deleted,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            deletedAt: row.deleted_at,
            createdBy: row.created_by,
            updatedBy: row.updated_by,
            deletedBy: row.deleted_by
        };
    }

    private mapTermsConditionsToCamelCase(row: any): IQuotationTermsConditionsItem {
        return {
            id: row.id,
            uid: row.uid,
            quotationUid: row.quotation_uid,
            title: row.title,
            description: row.description,
            sortOrder: row.sort_order,
            isActive: row.is_active,
            isDeleted: row.is_deleted,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            deletedAt: row.deleted_at,
            createdBy: row.created_by,
            updatedBy: row.updated_by,
            deletedBy: row.deleted_by
        };
    }

    async hasWonOrCompletedProject(tenantUid: string, leadUid: string): Promise<boolean> {
        const query = `
            SELECT 1
            FROM projects p
            LEFT JOIN project_statuses ps ON p.project_status_uid = ps.uid
            WHERE p.tenant_uid::varchar = $1
              AND p.lead_uid::varchar = $2
              AND p.is_deleted = 0
              AND (
                  (COALESCE(ps.is_closed, 0) = 1 AND LOWER(TRIM(COALESCE(ps.name, ''))) <> 'cancelled')
                  OR LOWER(TRIM(COALESCE(ps.name, ''))) IN ('completed', 'won', 'commissioned')
              )
            LIMIT 1
        `;
        const result = await this.pool.query(query, [tenantUid, leadUid]);
        return result.rows.length > 0;
    }
}
