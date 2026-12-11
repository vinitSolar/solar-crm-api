import pool from "@packages/connection.js";
import type { PoolClient } from "pg";
import crypto from "crypto";
import { QuotationRepository } from "../repositories/quotation.repository.js";
import { QuotationScopeOfWorkRepository } from "../../quotation-scope-of-work/repositories/quotation-scope-of-work.repository.js";
import { QuotationTermsConditionRepository } from "../../quotation-terms-conditions/repositories/quotation-terms-condition.repository.js";
import { BankDetailRepository } from "../../bank-details/repositories/bank-detail.repository.js";
import { UserRepository } from "../../users/repositories/user.repository.js";
import { CustomError } from "../../../middlewares/error.middleware.js";
import { isRedisAvailable } from "../../notification/helpers/redis-health.helper.js";
import { QueueSnapshotStrategy, DirectSnapshotStrategy } from "../strategies/snapshot.strategy.js";
import { QUOTATION_VALIDATION_MESSAGES, DEFAULT_SCOPE_OF_WORK } from "../constants/quotation.constants.js";
import { toSafeQuotation, type SafeQuotationResponse } from "../dto/quotation.dto.js";
import { storageService } from "@packages/storage/index.js";
import { QuotationPdfGenerator } from "./pdf-generator.service.js";
import type {
    ICreateQuotationRequest,
    IUpdateQuotationRequest,
    IQuotationPaginationQuery,
    IQuotationItem,
    IQuotationScopeOfWorkItem,
    IQuotationTermsConditionsItem
} from "../interfaces/quotation.interface.js";
import { logger } from "@packages/logger/logger.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { notificationService, NOTIFICATION_CHANNEL, NOTIFICATION_TEMPLATE } from "../../notification/index.js";
import { calculateDynamicRuleSubsidy, calculateCentralSuryaGharSubsidy } from "../../state-subsidy-rules/utils/subsidy-calculator.js";
import { statusEventBus, STATUS_EVENTS } from "../../automation/index.js";
import { CustomerHistoryService } from "../../customer-history/index.js";
import { calculateQuotationPricing, roundCurrency } from "../utils/quotation-pricing.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedDefaultLogoBase64: string | null = null;

function getDefaultLogoBase64(): string {
    if (cachedDefaultLogoBase64 !== null) {
        return cachedDefaultLogoBase64;
    }
    const pathsToTry = [
        path.join(process.cwd(), "apps/api/public/assets/sunselect-logo.svg"),
        path.join(process.cwd(), "dist/apps/api/public/assets/sunselect-logo.svg"),
        path.join(process.cwd(), "apps/api/public/assets/email/sunselect-logo.svg"),
        path.join(process.cwd(), "dist/apps/api/public/assets/email/sunselect-logo.svg"),
        path.join(__dirname, "../../../../public/assets/sunselect-logo.svg"),
        path.join(__dirname, "../../../../public/assets/email/sunselect-logo.svg"),
        path.join(__dirname, "../assets/Images/Logo---Sunselect---White.png"),
        path.join(process.cwd(), "apps/api/public/uploads/sunselect-logo.svg"),
        path.join(__dirname, "../../../../public/uploads/sunselect-logo.svg"),
        path.join(__dirname, "../../../../../apps/api/public/uploads/sunselect-logo.svg"),
        path.join(__dirname, "../../../../../../apps/api/public/uploads/sunselect-logo.svg")
    ];
    for (const p of pathsToTry) {
        if (fs.existsSync(p)) {
            try {
                const fileBuffer = fs.readFileSync(p);
                const isSvg = p.endsWith(".svg");
                const mime = isSvg ? "image/svg+xml" : "image/png";
                cachedDefaultLogoBase64 = `data:${mime};base64,${fileBuffer.toString("base64")}`;
                return cachedDefaultLogoBase64;
            } catch (err) {
                logger.error(`Failed to read default logo from path: ${p}`, err);
            }
        }
    }
    logger.warn("Default logo file not found in any of the search paths.");
    cachedDefaultLogoBase64 = "";
    return cachedDefaultLogoBase64;
}

async function resolveImageToBase64(imagePathOrUrl: string | null | undefined): Promise<string | null> {
    if (!imagePathOrUrl) return null;
    if (imagePathOrUrl.startsWith("data:")) return imagePathOrUrl;

    const key = storageService.extractStorageKey(imagePathOrUrl) || imagePathOrUrl;
    const pathsToTry = [
        storageService.getLocalFilePath(key),
        path.resolve(process.cwd(), "apps/api/public/uploads", key),
        path.resolve(process.cwd(), "dist/apps/api/public/uploads", key),
        path.resolve(process.cwd(), "public/uploads", key),
        path.resolve(process.cwd(), key),
        path.resolve(__dirname, "../../public/uploads", key),
        path.resolve(__dirname, "../../../public/uploads", key),
        path.resolve(__dirname, "../../../../public/uploads", key),
        path.resolve(__dirname, "../../../../../public/uploads", key),
        path.resolve(__dirname, "../../../../../apps/api/public/uploads", key),
        path.resolve("C:/Sunselect-India/solar-crm-api/apps/api/public/uploads", key),
        path.resolve("C:/Sunselect-India/solar-crm-2/solar-crm-api/apps/api/public/uploads", key),
    ];

    for (const p of pathsToTry) {
        if (fs.existsSync(p)) {
            try {
                const ext = path.extname(p).toLowerCase().replace(".", "");
                const mime = ext === "svg" ? "image/svg+xml" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
                const buf = fs.readFileSync(p);
                return `data:${mime};base64,${buf.toString("base64")}`;
            } catch (err) {
                logger.warn(`Failed to read local image to base64: ${p}`, { err });
            }
        }
    }

    const publicUrl = storageService.getPublicUrl(imagePathOrUrl) || imagePathOrUrl;
    if (publicUrl && (publicUrl.startsWith("http://") || publicUrl.startsWith("https://"))) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 3000);
            const resp = await fetch(publicUrl, { signal: controller.signal });
            clearTimeout(timeout);
            if (resp.ok) {
                const buffer = Buffer.from(await resp.arrayBuffer());
                const contentType = resp.headers.get("content-type") || "image/jpeg";
                return `data:${contentType};base64,${buffer.toString("base64")}`;
            }
        } catch {
            // fallback to publicUrl
        }
    }

    return publicUrl;
}

export class QuotationService {
    private static readonly inFlightPdfs = new Map<string, Promise<{ pdfUrl: string; pdfPath: string }>>();

    public static isGeneratingPdf(quotationUid: string): boolean {
        return QuotationService.inFlightPdfs.has(quotationUid);
    }

    private readonly repository: QuotationRepository;
    private readonly scopeOfWorkRepo: QuotationScopeOfWorkRepository;
    private readonly termsConditionRepo: QuotationTermsConditionRepository;
    private readonly customerHistoryService: CustomerHistoryService;

    constructor(deps?: {
        repository?: QuotationRepository;
        scopeOfWorkRepo?: QuotationScopeOfWorkRepository;
        termsConditionRepo?: QuotationTermsConditionRepository;
        customerHistoryService?: CustomerHistoryService;
    }) {
        this.repository = deps?.repository ?? new QuotationRepository();
        this.scopeOfWorkRepo = deps?.scopeOfWorkRepo ?? new QuotationScopeOfWorkRepository();
        this.termsConditionRepo = deps?.termsConditionRepo ?? new QuotationTermsConditionRepository();
        this.customerHistoryService = deps?.customerHistoryService ?? new CustomerHistoryService(pool);
    }

    private async resolvePreparedItems(
        client: PoolClient,
        packageProductsInput: Array<{
            productUid: string;
            quantity: number;
            productName?: string;
            pricePerUnit?: number;
            gstPercentage?: number;
            description?: string | null;
            brandName?: string;
            unitName?: string;
        }>,
        extraProductsInput: Array<{
            productUid: string;
            quantity: number;
            productName?: string;
            pricePerUnit?: number;
            gstPercentage?: number;
            description?: string | null;
        }>
    ): Promise<Array<{
        productUid: string;
        productName: string;
        brandName: string;
        unitName: string;
        quantity: number;
        pricePerUnit: number;
        gstPercentage: number;
        lineTotal: number;
        description: string | null;
        isExtra: number;
    }>> {
        const allProducts = [
            ...packageProductsInput.map(p => ({ ...p, isExtra: 0 })),
            ...extraProductsInput.map(p => ({ ...p, isExtra: 1 }))
        ];

        if (allProducts.length === 0) {
            throw new CustomError("Quotation must have at least one product.", 400);
        }

        const uniqueProductUids = Array.from(new Set(allProducts.map(p => p.productUid)));
        const catalogProductsList = await this.repository.getCatalogProductsDetails(uniqueProductUids);
        const catalogProductsMap = new Map(catalogProductsList.map(cp => [cp.productUid, cp]));

        const resolved: Array<{
            productUid: string;
            productName: string;
            brandName: string;
            unitName: string;
            quantity: number;
            pricePerUnit: number;
            gstPercentage: number;
            lineTotal: number;
            description: string | null;
            isExtra: number;
        }> = [];

        for (const itemInput of allProducts) {
            let productName = itemInput.productName;
            let pricePerUnit = itemInput.pricePerUnit;
            let gstPercentage = itemInput.gstPercentage;
            let brandName = (itemInput as any).brandName ?? "Generic";
            let unitName = (itemInput as any).unitName ?? "Units";

            const catalogProduct = catalogProductsMap.get(itemInput.productUid);
            if (catalogProduct) {
                productName = productName ?? catalogProduct.name;
                pricePerUnit = pricePerUnit ?? catalogProduct.pricePerUnit;
                gstPercentage = gstPercentage ?? catalogProduct.gstPercentage;
                brandName = catalogProduct.brandName;
                unitName = catalogProduct.unitName;
            }

            if (!productName || pricePerUnit === undefined || gstPercentage === undefined) {
                const errorMsg = await this.checkMissingProductDetails(client, itemInput.productUid);
                throw new CustomError(errorMsg, 400);
            }

            const lineTotal = roundCurrency(itemInput.quantity * pricePerUnit);

            resolved.push({
                productUid: itemInput.productUid,
                productName,
                brandName,
                unitName,
                quantity: itemInput.quantity,
                pricePerUnit,
                gstPercentage,
                lineTotal,
                description: itemInput.description ?? null,
                isExtra: itemInput.isExtra
            });
        }

        return resolved;
    }

    async create(tenantUid: string, data: ICreateQuotationRequest, createdBy: string): Promise<SafeQuotationResponse> {
        // 1. Validate Lead exists for this tenant and fetch its details
        const lead = await this.repository.getLeadDetails(tenantUid, data.leadUid);
        if (!lead) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.LEAD_NOT_FOUND, 400);
        }

        const hasCompletedProject = await this.repository.hasWonOrCompletedProject(tenantUid, data.leadUid);
        if (hasCompletedProject) {
            throw new CustomError("Cannot create a new quotation because a project for this lead is already won/completed.", 400);
        }

        // Determine system size from input first, fall back to lead if input does not have it, or throw if neither has it
        const systemSize = data.systemSize ?? lead.systemSize ?? 0;
        if (systemSize <= 0) {
            throw new CustomError("System size must be a positive number (not found on input or lead)", 400);
        }

        const client = await this.repository.getPoolClient();
        try {
            await client.query("BEGIN");

            // 2. Generate sequential quote number on backend (thread-safe locking)
            const now = new Date();
            const year = now.getFullYear();
            const month = String(now.getMonth() + 1).padStart(2, "0");
            const day = String(now.getDate()).padStart(2, "0");
            const dateStr = `${year}${month}${day}`;

            const lastQuoteNumber = await this.repository.getLastQuotationNumberForDate(client, dateStr);
            let nextQuoteNumber = "";
            if (lastQuoteNumber) {
                const lastSuffix = parseInt(lastQuoteNumber.slice(-4), 10);
                const nextSuffix = String(lastSuffix + 1).padStart(4, "0");
                nextQuoteNumber = `QT-${dateStr}${nextSuffix}`;
            } else {
                nextQuoteNumber = `QT-${dateStr}0001`;
            }

            // 3. Resolve package, products, and subsidies before pricing calculation
            const packageDetails = data.packageUid
                ? await this.repository.findPackagePricingDetails(data.packageUid)
                : null;
            if (data.packageUid && !packageDetails) {
                throw new CustomError("Selected package was not found.", 400);
            }

            let packageProducts = data.packageProducts || [];
            if (data.packageUid && packageProducts.length === 0) {
                const dbPkgProducts = await this.repository.findProductsByPackageUid(data.packageUid);
                packageProducts = dbPkgProducts.map(r => ({
                    productUid: r.productUid,
                    quantity: Number(r.quantity),
                    productName: r.productName,
                    pricePerUnit: Number(r.pricePerUnit),
                    gstPercentage: Number(r.gstPercentage),
                    ...(r.description !== null && r.description !== undefined ? { description: r.description } : {})
                }));
            }

            const resolvedItems = await this.resolvePreparedItems(
                client,
                packageProducts,
                data.extraProducts || []
            );

            let subsidyData = data.subsidyData;
            if ((!subsidyData || subsidyData.length === 0) && systemSize > 0) {
                const rules = await this.repository.getActiveSubsidyRulesForState(lead?.state || null);
                const leadCategory = (lead as any)?.category || 1;
                const centralRule = rules.find(r => {
                    const name = (r.schemeName || "").toLowerCase();
                    return !r.stateUid || r.stateUid === "All" || (name.includes("surya") && name.includes("ghar"));
                });
                const stateRule = lead?.state
                    ? rules.find(r => r !== centralRule && Boolean(r.stateUid) && r.stateUid !== "All")
                    : undefined;

                const calculatedItems: Array<{ uid: string; name: string; amount: number; description?: string }> = [];

                let centralAmount = 0;
                if (centralRule) {
                    const res = calculateDynamicRuleSubsidy(centralRule, systemSize, leadCategory);
                    centralAmount = res.amount;
                    if (centralAmount > 0) {
                        const item: { uid: string; name: string; amount: number; description?: string } = {
                            uid: centralRule.uid,
                            name: centralRule.schemeName || "PM Surya Ghar: Muft Bijli Yojana (Central CFA)",
                            amount: centralAmount
                        };
                        if (res.description) item.description = res.description;
                        calculatedItems.push(item);
                    }
                } else {
                    centralAmount = calculateCentralSuryaGharSubsidy(systemSize);
                    if (centralAmount > 0) {
                        calculatedItems.push({
                            uid: crypto.randomUUID(),
                            name: "PM Surya Ghar: Muft Bijli Yojana (Central CFA)",
                            amount: centralAmount
                        });
                    }
                }

                if (stateRule) {
                    const res = calculateDynamicRuleSubsidy(stateRule, systemSize, leadCategory, centralAmount);
                    if (res.amount > 0 && res.isEligible !== false) {
                        const item: { uid: string; name: string; amount: number; description?: string } = {
                            uid: stateRule.uid,
                            name: stateRule.schemeName || `${lead?.state ?? "State"} State Subsidy`,
                            amount: res.amount
                        };
                        if (res.description) item.description = res.description;
                        calculatedItems.push(item);
                    }
                }

                subsidyData = calculatedItems;
            }

            const positiveSubsidies = (subsidyData ?? []).filter((item: any) => Number(item?.amount) > 0);

            // 4. Authoritatively compute quotation pricing on the backend
            const pricing = calculateQuotationPricing({
                hasPackage: Boolean(data.packageUid),
                packageRecommendedPrice: packageDetails?.recommendedPrice ?? null,
                packageGst: packageDetails?.gst ?? null,
                items: resolvedItems,
                extra: data.extra ?? null,
                discount: data.discount ?? 0,
                subsidyData: positiveSubsidies
            });

            const payload: {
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
            } = {
                leadUid: data.leadUid,
                subtotal: pricing.subtotal,
                gstAmount: pricing.gstAmount,
                grandTotal: pricing.grandTotal,
                discount: pricing.discount,
                subsidyData: positiveSubsidies,
                netCustomerCost: pricing.netCustomerCost,
                quotationNumber: nextQuoteNumber,
                systemSize: systemSize,
                validTill: data.validTill,
                status: 0,
                notes: data.notes ?? null,
                extra: data.extra ?? null
            };
            if (data.packageUid !== undefined) payload.packageUid = data.packageUid;

            const quotation = await this.repository.create(client, tenantUid, payload, createdBy);

            const createdItems: IQuotationItem[] = await Promise.all(
                resolvedItems.map(item => this.repository.createItem(client, quotation.uid, item, createdBy))
            );

            // 5. Resolve and save scope of work snapshot
            const createdSows: IQuotationScopeOfWorkItem[] = [];
            const allScopeOfWork = [
                ...(data.scopeOfWork?.map(s => ({ ...s, isExtra: false })) || []),
                ...(data.extraScopeOfWork?.map(s => ({ ...s, isExtra: true })) || [])
            ];

            const shouldLoadDefaultSows = 
                (data.scopeOfWork === undefined || data.scopeOfWork.length === 0) && 
                (data.extraScopeOfWork === undefined || data.extraScopeOfWork.length === 0);

            const shouldLoadDefaultTcs = 
                data.termsConditions === undefined || data.termsConditions.length === 0;

            if (shouldLoadDefaultSows) {
                let defaultSows: Array<{ uid?: string; title: string; value: string; sortOrder?: number }> = [];
                if (quotation.packageUid) {
                    const packageSows = await this.repository.findScopeOfWorkByPackageUid(quotation.packageUid);
                    if (packageSows.length > 0) {
                        defaultSows = packageSows;
                    }
                }
                if (defaultSows.length === 0) {
                    const tenantSows = await this.scopeOfWorkRepo.findAllActive(tenantUid);
                    if (tenantSows.length > 0) {
                        defaultSows = tenantSows;
                    }
                }
                if (defaultSows.length === 0) {
                    defaultSows = DEFAULT_SCOPE_OF_WORK.map((s, idx) => ({
                        title: s.title,
                        value: s.value,
                        sortOrder: idx + 1
                    }));
                }
                const defaultSowInsertPromises = defaultSows.map((defaultSow, idx) => 
                    this.repository.createScopeOfWorkItem(client, quotation.uid, {
                        scopeOfWorkUid: defaultSow.uid || null,
                        title: defaultSow.title,
                        value: defaultSow.value,
                        sortOrder: defaultSow.sortOrder ?? (idx + 1)
                    }, createdBy)
                );
                createdSows.push(...(await Promise.all(defaultSowInsertPromises)));
            } else if (allScopeOfWork.length > 0) {
                const sowUids = allScopeOfWork.map(s => s.scopeOfWorkUid).filter((uid): uid is string => Boolean(uid));
                const uniqueSowUids = Array.from(new Set(sowUids));
                const dbSows = await this.scopeOfWorkRepo.findByUids(tenantUid, uniqueSowUids);
                const sowsMap = new Map(dbSows.map(s => [s.uid, s]));

                const sowInsertPromises = allScopeOfWork.map(async (sowInput, i) => {
                    const dbSow = sowInput.scopeOfWorkUid ? sowsMap.get(sowInput.scopeOfWorkUid) : undefined;
                    
                    if (sowInput.scopeOfWorkUid && !dbSow && (!sowInput.title || !sowInput.value)) {
                        throw new CustomError(`Invalid Scope of Work UID: ${sowInput.scopeOfWorkUid}`, 400);
                    }

                    const title = sowInput.title ?? dbSow?.title;
                    const value = sowInput.value ?? dbSow?.value;

                    if (!title || !value) {
                         throw new CustomError(`Scope of Work title and value are required.`, 400);
                    }

                    return this.repository.createScopeOfWorkItem(client, quotation.uid, {
                        scopeOfWorkUid: sowInput.scopeOfWorkUid ?? null,
                        title: title,
                        value: value,
                        sortOrder: sowInput.sortOrder ?? (i + 1),
                        isExtra: sowInput.isExtra
                    }, createdBy);
                });
                createdSows.push(...(await Promise.all(sowInsertPromises)));
            }

            // 6. Resolve and save terms and conditions snapshot
            const createdTcs: IQuotationTermsConditionsItem[] = [];
            if (shouldLoadDefaultTcs) {
                const defaultTcs = await this.termsConditionRepo.findAllActive(tenantUid);
                const defaultTcInsertPromises = defaultTcs.map(defaultTc => 
                    this.repository.createTermsConditionsItem(client, quotation.uid, {
                        title: defaultTc.title,
                        description: defaultTc.description,
                        sortOrder: defaultTc.sortOrder
                    }, createdBy)
                );
                createdTcs.push(...(await Promise.all(defaultTcInsertPromises)));
            } else if (data.termsConditions && data.termsConditions.length > 0) {
                const tcInsertPromises = data.termsConditions.map((tcInput, i) => 
                    this.repository.createTermsConditionsItem(client, quotation.uid, {
                        title: tcInput.title,
                        description: tcInput.description,
                        sortOrder: tcInput.sortOrder ?? (i + 1)
                    }, createdBy)
                );
                createdTcs.push(...(await Promise.all(tcInsertPromises)));
            }

            await client.query("COMMIT");

            // Record customer history snapshot with assigned package and exact pricing details
            this.customerHistoryService.recordQuotationHistory(
                tenantUid,
                lead,
                quotation,
                createdItems,
                createdBy
            ).catch(err => {
                logger.error(`Failed to record quotation history for lead ${quotation.leadUid}`, err);
            });

            // Deactivate other quotations for this lead in the background
            this.repository.deactivateOtherQuotations(tenantUid, quotation.leadUid, quotation.uid, createdBy).catch(err => {
                logger.error(`Failed to deactivate older quotations for lead ${quotation.leadUid}`, err);
            });

            // Trigger background snapshot and PDF generation (non-blocking for ultra-fast API response)
            setImmediate(async () => {
                try {
                    const strategy = isRedisAvailable() ? new QueueSnapshotStrategy() : new DirectSnapshotStrategy();
                    await strategy.execute(tenantUid, quotation.uid, createdBy);

                    const pdfResult = await this.generatePdf(tenantUid, quotation.uid, createdBy, 'v3');
                    if (pdfResult.pdfUrl) {
                        this.sendQuotationEmailBackground(tenantUid, quotation.uid, pdfResult.pdfUrl, createdBy).catch(err => {
                            logger.error(`Failed to trigger background quotation email sending:`, err);
                        });
                    }
                } catch (err: any) {
                    const errorMsg = err?.message || "Failed to generate quotation snapshot or PDF.";
                    logger.error(`Background PDF creation failed for Quote: ${quotation.uid}`, err);
                    await this.sendQuotationFailedNotification(tenantUid, quotation.uid, createdBy, errorMsg);
                }
            });

            const quotationWithPdf = {
                ...quotation,
                pdfUrl: null,
                pdfPath: null
            };

            // Emit Quotation Sent event for automated lead status progression
            statusEventBus.emitEvent(STATUS_EVENTS.QUOTATION_SENT, {
                tenantUid,
                actorUid: createdBy,
                entityType: "quotation",
                entityUid: quotation.uid,
                metadata: { leadUid: quotation.leadUid }
            });

            return toSafeQuotation(quotationWithPdf, createdItems, createdSows, createdTcs);
        } catch (error: any) {
            await client.query("ROLLBACK");
            const errorMsg = error?.message || "Quotation creation failed.";
            this.sendQuotationFailedNotification(tenantUid, "N/A", createdBy, errorMsg, data).catch(err => {
                logger.error(`Failed to dispatch creation failure alert for Lead: ${data.leadUid}`, err);
            });
            throw error;
        } finally {
            client.release();
        }
    }

    async getByUid(tenantUid: string, uid: string): Promise<SafeQuotationResponse> {
        const quotation = await this.repository.findByUid(tenantUid, uid);
        if (!quotation) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.RECORD_NOT_FOUND, 404);
        }

        const [items, sows, tcs] = await Promise.all([
            this.repository.findItemsByQuotationUid(quotation.uid),
            this.repository.findScopeOfWorkByQuotationUid(quotation.uid),
            this.repository.findTermsConditionsByQuotationUid(quotation.uid)
        ]);

        return toSafeQuotation(quotation, items, sows, tcs);
    }

    async update(tenantUid: string, uid: string, data: IUpdateQuotationRequest, updatedBy: string): Promise<SafeQuotationResponse> {
        const existing = await this.repository.findByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.RECORD_NOT_FOUND, 404);
        }

        if (existing.status === 4) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.CANNOT_EDIT_CONVERTED, 400);
        }

        if (data.leadUid) {
            const leadExists = await this.repository.leadExists(tenantUid, data.leadUid);
            if (!leadExists) {
                throw new CustomError(QUOTATION_VALIDATION_MESSAGES.LEAD_NOT_FOUND, 400);
            }
        }

        const client = await this.repository.getPoolClient();
        try {
            await client.query("BEGIN");

            const hasItemsUpdate = data.packageProducts !== undefined || data.extraProducts !== undefined;
            const effectivePackageUid = data.packageUid !== undefined ? data.packageUid : existing.packageUid;
            const shouldRecalculatePricing =
                hasItemsUpdate ||
                data.packageUid !== undefined ||
                data.extra !== undefined ||
                data.discount !== undefined ||
                data.subsidyData !== undefined ||
                data.subtotal !== undefined ||
                data.gstAmount !== undefined ||
                data.grandTotal !== undefined ||
                data.netCustomerCost !== undefined;

            const existingItems = (hasItemsUpdate && data.packageProducts === undefined) || (shouldRecalculatePricing && !hasItemsUpdate)
                ? await this.repository.findItemsByQuotationUid(uid)
                : [];

            let resolvedItems: Array<{
                productUid: string;
                productName: string;
                brandName: string;
                unitName: string;
                quantity: number;
                pricePerUnit: number;
                gstPercentage: number;
                lineTotal: number;
                description: string | null;
                isExtra: number;
            }> = [];

            if (hasItemsUpdate) {
                let packageProductsInput = data.packageProducts;
                if (packageProductsInput === undefined) {
                    const existingPackageItems = existingItems.filter(item => !item.isExtra);
                    if (existingPackageItems.length > 0) {
                        packageProductsInput = existingPackageItems.map(item => ({
                            productUid: item.productUid,
                            quantity: Number(item.quantity),
                            productName: item.productName,
                            pricePerUnit: Number(item.pricePerUnit),
                            gstPercentage: Number(item.gstPercentage),
                            ...(item.description !== null && item.description !== undefined ? { description: item.description } : {})
                        }));
                    } else if (effectivePackageUid) {
                        const dbPkgProducts = await this.repository.findProductsByPackageUid(effectivePackageUid);
                        packageProductsInput = dbPkgProducts.map(item => ({
                            productUid: item.productUid,
                            quantity: Number(item.quantity),
                            productName: item.productName,
                            pricePerUnit: Number(item.pricePerUnit),
                            gstPercentage: Number(item.gstPercentage),
                            ...(item.description !== null && item.description !== undefined ? { description: item.description } : {})
                        }));
                    } else {
                        packageProductsInput = [];
                    }
                }

                resolvedItems = await this.resolvePreparedItems(
                    client,
                    packageProductsInput,
                    data.extraProducts || []
                );
            }

            // Update basic quotation fields dynamically to avoid exactOptionalPropertyTypes constraint conflicts
            const updatePayload: {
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
            } = {};

            if (data.leadUid !== undefined) updatePayload.leadUid = data.leadUid;
            if (data.packageUid !== undefined) updatePayload.packageUid = data.packageUid;
            if (data.subsidyData !== undefined) {
                updatePayload.subsidyData = data.subsidyData.filter((item: any) => Number(item?.amount) > 0);
            }
            if (data.extra !== undefined) updatePayload.extra = data.extra;
            if (data.systemSize !== undefined) updatePayload.systemSize = data.systemSize;
            if (data.validTill !== undefined) updatePayload.validTill = data.validTill;
            if (data.status !== undefined) updatePayload.status = data.status;
            if (data.notes !== undefined) updatePayload.notes = data.notes ?? null;

            if (shouldRecalculatePricing) {
                const packageDetails = effectivePackageUid
                    ? await this.repository.findPackagePricingDetails(effectivePackageUid)
                    : null;
                if (data.packageUid && !packageDetails) {
                    throw new CustomError("Selected package was not found.", 400);
                }

                const effectiveItems = hasItemsUpdate ? resolvedItems : existingItems;
                const effectiveExtra = data.extra !== undefined ? data.extra : existing.extra;
                const effectiveDiscount = data.discount !== undefined ? data.discount : existing.discount;
                const effectiveSubsidyData = updatePayload.subsidyData !== undefined
                    ? updatePayload.subsidyData
                    : existing.subsidyData;

                const pricing = calculateQuotationPricing({
                    hasPackage: Boolean(effectivePackageUid),
                    packageRecommendedPrice: packageDetails?.recommendedPrice ?? null,
                    packageGst: packageDetails?.gst ?? null,
                    items: effectiveItems,
                    extra: effectiveExtra ?? null,
                    discount: effectiveDiscount,
                    subsidyData: effectiveSubsidyData
                });

                updatePayload.subtotal = pricing.subtotal;
                updatePayload.gstAmount = pricing.gstAmount;
                updatePayload.grandTotal = pricing.grandTotal;
                updatePayload.discount = pricing.discount;
                updatePayload.netCustomerCost = pricing.netCustomerCost;
            }

            const updatedQuotation = await this.repository.update(client, tenantUid, uid, updatePayload, updatedBy);

            if (!updatedQuotation) {
                throw new CustomError("Failed to update quotation", 500);
            }

            // Products update (replacement strategy)
            let items: IQuotationItem[] = [];
            if (hasItemsUpdate) {
                await this.repository.deleteItemsByQuotationUid(client, updatedQuotation.uid);
                items = await Promise.all(
                    resolvedItems.map(item => this.repository.createItem(client, updatedQuotation.uid, item, updatedBy))
                );
            } else {
                items = existingItems.length > 0 ? existingItems : await this.repository.findItemsByQuotationUid(updatedQuotation.uid);
            }

            // Scope of work update (replacement strategy)
            let sows: IQuotationScopeOfWorkItem[] = [];
            if (data.scopeOfWork !== undefined || data.extraScopeOfWork !== undefined) {
                await this.repository.deleteScopeOfWorkItemsByQuotationUid(client, updatedQuotation.uid);
                
                const allScopeOfWork = [
                    ...(data.scopeOfWork?.map(s => ({ ...s, isExtra: false })) || []),
                    ...(data.extraScopeOfWork?.map(s => ({ ...s, isExtra: true })) || [])
                ];

                const sowUids = allScopeOfWork.map(s => s.scopeOfWorkUid).filter((uid): uid is string => Boolean(uid));
                const uniqueSowUids = Array.from(new Set(sowUids));
                const dbSows = await this.scopeOfWorkRepo.findByUids(tenantUid, uniqueSowUids);
                const sowsMap = new Map(dbSows.map(s => [s.uid, s]));

                const sowInsertPromises = allScopeOfWork.map(async (sowInput, i) => {
                    const dbSow = sowInput.scopeOfWorkUid ? sowsMap.get(sowInput.scopeOfWorkUid) : undefined;
                    
                    if (sowInput.scopeOfWorkUid && !dbSow && (!sowInput.title || !sowInput.value)) {
                        throw new CustomError(`Invalid Scope of Work UID: ${sowInput.scopeOfWorkUid}`, 400);
                    }

                    const title = sowInput.title ?? dbSow?.title;
                    const value = sowInput.value ?? dbSow?.value;

                    if (!title || !value) {
                         throw new CustomError(`Scope of Work title and value are required.`, 400);
                    }

                    return this.repository.createScopeOfWorkItem(client, updatedQuotation.uid, {
                        scopeOfWorkUid: sowInput.scopeOfWorkUid ?? null,
                        title: title,
                        value: value,
                        sortOrder: sowInput.sortOrder ?? (i + 1),
                        isExtra: sowInput.isExtra
                    }, updatedBy);
                });
                sows.push(...(await Promise.all(sowInsertPromises)));
            } else {
                sows = await this.repository.findScopeOfWorkByQuotationUid(updatedQuotation.uid);
                if (sows.length === 0) {
                    let defaultSows = await this.scopeOfWorkRepo.findAllActive(tenantUid);
                    if (defaultSows.length === 0) {
                        defaultSows = DEFAULT_SCOPE_OF_WORK.map((s, idx) => ({
                            uid: "",
                            tenantUid,
                            title: s.title,
                            value: s.value,
                            sortOrder: idx + 1,
                            isDefault: 1,
                            isActive: 1,
                            isDeleted: 0,
                            createdAt: new Date(),
                            updatedAt: new Date()
                        })) as any;
                    }
                    const defaultSowInsertPromises = defaultSows.map(defaultSow => 
                        this.repository.createScopeOfWorkItem(client, updatedQuotation.uid, {
                            scopeOfWorkUid: defaultSow.uid || null,
                            title: defaultSow.title,
                            value: defaultSow.value,
                            sortOrder: defaultSow.sortOrder
                        }, updatedBy)
                    );
                    sows = await Promise.all(defaultSowInsertPromises);
                }
            }

            // Terms and conditions update (replacement strategy)
            let tcs: IQuotationTermsConditionsItem[] = [];
            if (data.termsConditions !== undefined) {
                await this.repository.deleteTermsConditionsItemsByQuotationUid(client, updatedQuotation.uid);
                const tcInsertPromises = data.termsConditions.map((tcInput, i) => 
                    this.repository.createTermsConditionsItem(client, updatedQuotation.uid, {
                        title: tcInput.title,
                        description: tcInput.description,
                        sortOrder: tcInput.sortOrder ?? (i + 1)
                    }, updatedBy)
                );
                tcs.push(...(await Promise.all(tcInsertPromises)));
            } else {
                tcs = await this.repository.findTermsConditionsByQuotationUid(updatedQuotation.uid);
            }

            // Fetch final items for return
            const finalItems = await this.repository.findItemsByQuotationUid(updatedQuotation.uid);

            await client.query("COMMIT");

            // Emit Quotation Approved/Converted event if status was updated
            if (data.status === 2 || data.status === 4) {
                statusEventBus.emitEvent(STATUS_EVENTS.QUOTATION_APPROVED, {
                    tenantUid,
                    actorUid: updatedBy,
                    entityType: "quotation",
                    entityUid: updatedQuotation.uid,
                    metadata: { leadUid: updatedQuotation.leadUid, status: data.status }
                });
            }

            // Trigger background snapshot and PDF regeneration (non-blocking for fast API response)
            setImmediate(async () => {
                try {
                    const strategy = isRedisAvailable() ? new QueueSnapshotStrategy() : new DirectSnapshotStrategy();
                    await strategy.execute(tenantUid, updatedQuotation.uid, updatedBy);

                    await this.generatePdf(tenantUid, updatedQuotation.uid, updatedBy, 'v3');
                } catch (err: any) {
                    const errorMsg = err?.message || "Failed to regenerate quotation snapshot or PDF.";
                    logger.error(`Background PDF regeneration failed for Quote: ${updatedQuotation.uid}`, err);
                    await this.sendQuotationFailedNotification(tenantUid, updatedQuotation.uid, updatedBy, errorMsg);
                }
            });

            const updatedQuotationWithPdf = {
                ...updatedQuotation,
                pdfUrl: null,
                pdfPath: null
            };

            return toSafeQuotation(updatedQuotationWithPdf, items, sows, tcs);
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    async list(tenantUid: string, query: IQuotationPaginationQuery): Promise<{
        data: SafeQuotationResponse[];
        meta: { total: number; page: number; limit: number; totalPages: number };
    }> {
        const page = query.page ?? 1;
        const limit = query.limit ?? 10;
        const search = query.search;
        const status = query.status ?? "active";
        const leadUid = query.leadUid;

        const { data: quotations, total } = await this.repository.list(tenantUid, page, limit, search, status, leadUid);

        if (quotations.length === 0) {
            return {
                data: [],
                meta: { total, page, limit, totalPages: 0 }
            };
        }

        const quoteUids = quotations.map(q => q.uid);

        const [allItems, allSows, allTcs] = await Promise.all([
            pool.query(`SELECT * FROM quotation_items WHERE quotation_uid = ANY($1) AND is_deleted = 0`, [quoteUids]),
            pool.query(`SELECT * FROM quotation_scope_of_work_items WHERE quotation_uid = ANY($1) AND is_deleted = 0`, [quoteUids]),
            pool.query(`SELECT * FROM quotation_terms_conditions_items WHERE quotation_uid = ANY($1) AND is_deleted = 0`, [quoteUids])
        ]);

        const itemsMap = new Map<string, any[]>();
        allItems.rows.forEach((row: any) => {
            const item = {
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
                isActive: row.is_active,
                isDeleted: row.is_deleted,
                createdAt: row.created_at,
                updatedAt: row.updated_at
            };
            const list = itemsMap.get(item.quotationUid) || [];
            list.push(item);
            itemsMap.set(item.quotationUid, list);
        });

        const sowsMap = new Map<string, any[]>();
        allSows.rows.forEach((row: any) => {
            const sow = {
                id: row.id,
                uid: row.uid,
                quotationUid: row.quotation_uid,
                title: row.title,
                value: row.value,
                sortOrder: row.sort_order,
                isActive: row.is_active,
                isDeleted: row.is_deleted,
                createdAt: row.created_at,
                updatedAt: row.updated_at
            };
            const list = sowsMap.get(sow.quotationUid) || [];
            list.push(sow);
            sowsMap.set(sow.quotationUid, list);
        });

        const tcsMap = new Map<string, any[]>();
        allTcs.rows.forEach((row: any) => {
            const tc = {
                id: row.id,
                uid: row.uid,
                quotationUid: row.quotation_uid,
                title: row.title,
                description: row.description,
                sortOrder: row.sort_order,
                isActive: row.is_active,
                isDeleted: row.is_deleted,
                createdAt: row.created_at,
                updatedAt: row.updated_at
            };
            const list = tcsMap.get(tc.quotationUid) || [];
            list.push(tc);
            tcsMap.set(tc.quotationUid, list);
        });

        const safeQuotations = quotations.map(q => {
            const items = itemsMap.get(q.uid) || [];
            const sows = sowsMap.get(q.uid) || [];
            const tcs = tcsMap.get(q.uid) || [];
            return toSafeQuotation(q, items, sows, tcs);
        });

        return {
            data: safeQuotations,
            meta: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        };
    }

    async getDropdown(tenantUid: string): Promise<Array<{ uid: string; quotationNumber: string }>> {
        const quotations = await this.repository.findAllActive(tenantUid);
        return quotations.map(q => ({
            uid: q.uid,
            quotationNumber: q.quotationNumber
        }));
    }

    async delete(tenantUid: string, uid: string, deletedBy: string): Promise<void> {
        const existing = await this.repository.findByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.RECORD_NOT_FOUND, 404);
        }

        const success = await this.repository.softDelete(tenantUid, uid, deletedBy);
        if (!success) {
            throw new CustomError("Failed to delete quotation", 500);
        }
    }

    async restore(tenantUid: string, uid: string, updatedBy: string): Promise<void> {
        const success = await this.repository.restore(tenantUid, uid, updatedBy);
        if (!success) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.RECORD_NOT_FOUND, 404);
        }
    }

    async convertToProject(tenantUid: string, uid: string, updatedBy: string): Promise<SafeQuotationResponse> {
        const existing = await this.repository.findByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(QUOTATION_VALIDATION_MESSAGES.RECORD_NOT_FOUND, 404);
        }

        const client = await this.repository.getPoolClient();
        try {
            await client.query("BEGIN");

            const updated = await this.repository.update(client, tenantUid, uid, {
                status: 4
            }, updatedBy);

            if (!updated) {
                throw new CustomError("Failed to convert quotation", 500);
            }

            await client.query("COMMIT");

            // Emit Quotation Approved / Converted to trigger automated Lead -> Won and Project creation
            statusEventBus.emitEvent(STATUS_EVENTS.QUOTATION_APPROVED, {
                tenantUid,
                actorUid: updatedBy,
                entityType: "quotation",
                entityUid: uid,
                metadata: { leadUid: existing.leadUid, status: 4, isConvertToProject: true }
            });

            const [items, sows, tcs] = await Promise.all([
                this.repository.findItemsByQuotationUid(updated.uid),
                this.repository.findScopeOfWorkByQuotationUid(updated.uid),
                this.repository.findTermsConditionsByQuotationUid(updated.uid)
            ]);

            return toSafeQuotation(updated, items, sows, tcs);
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Orchestrates fetching snapshots, lead details, franchise details,
     * calculating subsidies (Central PM-Surya Ghar + State dynamically),
     * rendering the HTML via Puppeteer, uploading the PDF to R2/Local storage,
     * and saving the resulting URL.
     * 
     * @param tenantUid Tenant franchise identifier
     * @param uid Quotation unique identifier
     * @param createdBy Authenticated user performing the generation
     * @returns Object containing public PDF storage URL and path key
     */
    async generatePdf(tenantUid: string, uid: string, createdBy: string, templateVersion: 'v2' | 'v3' = 'v3'): Promise<{ pdfUrl: string; pdfPath: string }> {
        const inFlight = QuotationService.inFlightPdfs.get(uid);
        if (inFlight) {
            logger.info(`PDF generation already in-flight for Quote UID: ${uid}. Reusing active task.`);
            return inFlight;
        }

        const task = (async () => {
            // 1. Fetch complete quotation details from snapshotted tables
            const quotation = await this.repository.findByUid(tenantUid, uid);
            if (!quotation) {
                throw new CustomError(QUOTATION_VALIDATION_MESSAGES.RECORD_NOT_FOUND, 404);
            }

            let [items, scopeOfWork, termsConditions] = await Promise.all([
                this.repository.findItemsByQuotationUid(quotation.uid),
                this.repository.findScopeOfWorkByQuotationUid(quotation.uid),
                this.repository.findTermsConditionsByQuotationUid(quotation.uid)
            ]);

            // If quotation items are not yet snapshotted but quotation has a package, resolve directly from package
            if (items.length === 0 && quotation.packageUid) {
                items = await this.repository.findProductsByPackageUid(quotation.packageUid);
            }

            // Fallback for Scope of Work if not yet snapshotted or empty
            if (scopeOfWork.length === 0) {
                if (quotation.packageUid) {
                    const packageSows = await this.repository.findScopeOfWorkByPackageUid(quotation.packageUid);
                    if (packageSows.length > 0) {
                        scopeOfWork = packageSows.map((s, idx) => ({
                            uid: `pkg-sow-${idx}`,
                            quotationUid: quotation.uid,
                            scopeOfWorkUid: s.scopeOfWorkUid ?? null,
                            title: s.title,
                            value: s.value,
                            sortOrder: s.sortOrder ?? (idx + 1),
                            isExtra: false,
                            createdAt: new Date(),
                            updatedAt: new Date()
                        })) as any;
                    }
                }
                if (scopeOfWork.length === 0) {
                    const tenantSows = await this.scopeOfWorkRepo.findAllActive(tenantUid);
                    if (tenantSows.length > 0) {
                        scopeOfWork = tenantSows.map((s, idx) => ({
                            uid: s.uid,
                            quotationUid: quotation.uid,
                            scopeOfWorkUid: s.uid,
                            title: s.title,
                            value: s.value,
                            sortOrder: s.sortOrder ?? (idx + 1),
                            isExtra: false,
                            createdAt: new Date(),
                            updatedAt: new Date()
                        })) as any;
                    } else {
                        scopeOfWork = DEFAULT_SCOPE_OF_WORK.map((s, idx) => ({
                            uid: `default-sow-${idx}`,
                            quotationUid: quotation.uid,
                            scopeOfWorkUid: null,
                            title: s.title,
                            value: s.value,
                            sortOrder: idx + 1,
                            isExtra: false,
                            createdAt: new Date(),
                            updatedAt: new Date()
                        })) as any;
                    }
                }
            }

            // Fallback for Terms and Conditions if not yet snapshotted
            if (termsConditions.length === 0) {
                const tenantTcs = await this.termsConditionRepo.findAllActive(tenantUid);
                if (tenantTcs.length > 0) {
                    termsConditions = tenantTcs.map((t, idx) => ({
                        uid: t.uid,
                        quotationUid: quotation.uid,
                        title: t.title,
                        description: t.description,
                        sortOrder: t.sortOrder ?? (idx + 1),
                        createdAt: new Date(),
                        updatedAt: new Date()
                    })) as any;
                }
            }

            // 2. Fetch Lead details for customer info
            const customer = await this.repository.getLeadDetails(tenantUid, quotation.leadUid);
            if (!customer) {
                throw new CustomError("Lead details not found for this quotation", 404);
            }

            // 3. Fetch Franchise details
            const franchise = await this.repository.getFranchiseDetails(tenantUid);
            if (!franchise) {
                throw new CustomError("Franchise details not found", 404);
            }

            // 4. Calculate Subtotal, GST and Grand Total via shared pricing calculator
            let packageGst: number | null = null;
            let packageName: string | null = null;
            let packageDescription: string | null = null;
            let packageRecommendedPrice: number | null = null;
            if (quotation.packageUid) {
                const pkg = await this.repository.findPackagePricingDetails(quotation.packageUid);
                if (pkg) {
                    packageGst = pkg.gst;
                    packageName = pkg.name;
                    packageDescription = pkg.description;
                    packageRecommendedPrice = pkg.recommendedPrice;
                }
            }

            const mappedItems = await Promise.all(items.map(async item => {
                const lineTotal = Number(item.lineTotal);
                const resolvedCatImg = await resolveImageToBase64(item.categoryImage);
                return {
                    productName: item.productName,
                    brandName: item.brandName,
                    unitName: item.unitName,
                    quantity: Number(item.quantity),
                    pricePerUnit: Number(item.pricePerUnit),
                    gstPercentage: Number(item.gstPercentage),
                    lineTotal: lineTotal,
                    description: item.description,
                    isExtra: (item as any).isExtra,
                    categoryName: item.categoryName ?? null,
                    categoryUid: item.categoryUid ?? null,
                    categoryImage: resolvedCatImg,
                    categoryTermsAndConditions: item.categoryTermsAndConditions ?? null,
                    capacity: item.capacity ?? null,
                    capacityUnit: item.capacityUnit ?? null,
                    warranty: item.warranty ?? null,
                    modelNumber: item.modelNumber ?? null
                };
            }));

            const activeSubsidyData = (Array.isArray(quotation.subsidyData) ? quotation.subsidyData : [])
                .filter((item: any) => Number(item?.amount) > 0);
            const showSubsidy = activeSubsidyData.length > 0;
            const systemSize = Number(quotation.systemSize);

            const pricing = calculateQuotationPricing({
                hasPackage: Boolean(quotation.packageUid),
                packageRecommendedPrice,
                packageGst,
                items: mappedItems,
                extra: quotation.extra ?? null,
                discount: quotation.discount,
                subsidyData: activeSubsidyData
            });

            // Status text mapping
            const statusMap: Record<number, string> = {
                0: "Draft",
                1: "Sent",
                2: "Approved",
                3: "Rejected",
                4: "Converted"
            };
            const statusText = statusMap[quotation.status] || "Draft";

            // Date formatting helper
            const formatDate = (date: Date) => {
                return new Date(date).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric"
                });
            };

            const bankDetailRepo = new BankDetailRepository(pool);
            const rawBankDetails = await bankDetailRepo.getDefault(tenantUid);
            const bankDetails = rawBankDetails ? {
                ...rawBankDetails,
                accountHolderName: rawBankDetails.accountName,
                qrCode: rawBankDetails.qrCode ? (storageService.getPublicUrl(rawBankDetails.qrCode) || rawBankDetails.qrCode) : null,
                qrCodeStorageKey: rawBankDetails.qrCode,
            } : null;

            // Resolve Sales Executive (who is creating or created this quotation)
            let salesExecutiveName = quotation.createdByName;
            const isUuid = (val?: string | null) => Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));

            if (!salesExecutiveName || isUuid(salesExecutiveName)) {
                const userUid = (quotation.createdBy && !isUuid(quotation.createdBy) ? null : quotation.createdBy) || createdBy;
                if (userUid) {
                    const userRes = await pool.query(
                        `SELECT NULLIF(TRIM(CONCAT(first_name, ' ', last_name)), '') AS name, email FROM users WHERE uid = $1`,
                        [userUid]
                    );
                    if (userRes.rows.length > 0) {
                        salesExecutiveName = userRes.rows[0].name || userRes.rows[0].email || null;
                    }
                }
            }

            // Fallback to assigned sales executive on the lead
            if (!salesExecutiveName || isUuid(salesExecutiveName)) {
                if (quotation.leadUid) {
                    const leadAssignedRes = await pool.query(
                        `SELECT NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS name, u.email
                         FROM leads l
                         JOIN users u ON l.assigned_to = u.uid
                         WHERE l.uid = $1`,
                        [quotation.leadUid]
                    );
                    if (leadAssignedRes.rows.length > 0) {
                        salesExecutiveName = leadAssignedRes.rows[0].name || leadAssignedRes.rows[0].email || null;
                    }
                }
            }

            // Prepare PDF Data payload
            const pdfData = {
                franchise: {
                    ...franchise,
                    logo: franchise.logo || getDefaultLogoBase64()
                },
                preparedBy: {
                    name: salesExecutiveName || franchise.name || '',
                    phone: franchise.mobile || '+91 98765 43210',
                    email: franchise.email || ''
                },
                bankDetails,
                customer,
                quotation: {
                    quotationNumber: quotation.quotationNumber,
                    validTill: formatDate(quotation.validTill),
                    systemSize,
                    statusText,
                    subtotal: pricing.subtotal,
                    gstAmount: pricing.gstAmount,
                    grandTotal: pricing.grandTotal,
                    discount: pricing.discount,
                    extra: quotation.extra ?? null,
                    packageGst,
                    packageName,
                    packageDescription,
                    packageRecommendedPrice,
                    hasPackage: Boolean(quotation.packageUid),
                    notes: quotation.notes,
                    createdAt: formatDate(quotation.createdAt),
                    createdByName: salesExecutiveName || quotation.createdByName || null
                },
                items: mappedItems,
                scopeOfWork: scopeOfWork.map(s => ({ title: s.title, value: s.value })),
                termsConditions: termsConditions.map(t => ({ title: t.title, description: t.description })),
                subsidy: {
                    subsidyData: activeSubsidyData as Array<{ uid: string; name: string; amount: number }>,
                    netCustomerCost: pricing.netCustomerCost,
                    showSubsidy
                }
            };

            // 6. Generate PDF Buffer using Puppeteer (defaults to v3)
            const startTime = performance.now();
            const pdfBuffer = await QuotationPdfGenerator.generatePdfBuffer(pdfData, templateVersion);
            const generationTime = performance.now() - startTime;
            logger.info(`PDF Generation for Quote ${quotation.uid} completed in ${generationTime.toFixed(2)} ms`);

            // 7. Upload PDF to Storage
            const uploadStartTime = performance.now();
            const fileName = `${quotation.quotationNumber}.pdf`;
            const mimeType = "application/pdf";
            const uploadFolder = `franchises/${franchise.code || "HO"}_${tenantUid}/quotations`;
            const { path: pdfPath } = await storageService.uploadFileWithPath(pdfBuffer, fileName, mimeType, uploadFolder);
            const uploadTime = performance.now() - uploadStartTime;
            logger.info(`PDF Upload for Quote ${quotation.uid} completed in ${uploadTime.toFixed(2)} ms`);

            // 8. Save PDF Path in Database
            await this.repository.updatePdfInfo(quotation.uid, pdfPath, createdBy);

            const pdfUrl = storageService.getPublicUrl(pdfPath)!;
            return { pdfUrl, pdfPath };
        })();

        QuotationService.inFlightPdfs.set(uid, task);
        try {
            return await task;
        } finally {
            QuotationService.inFlightPdfs.delete(uid);
        }
    }

    /**
     * Sends the quotation generated email to the customer asynchronously in the background.
     */
    private async sendQuotationEmailBackground(
        tenantUid: string,
        quotationUid: string,
        pdfUrl: string,
        createdBy: string
    ): Promise<void> {
        try {
            logger.info(`Starting notification dispatch for Quotation UID: ${quotationUid}`);

            // 1. Fetch complete quotation
            const quotation = await this.repository.findByUid(tenantUid, quotationUid);
            if (!quotation) {
                logger.error(`Failed to send quotation notification: Quotation not found [UID: ${quotationUid}]`);
                return;
            }

            // 2. Fetch Lead details
            const lead = await this.repository.getLeadDetails(tenantUid, quotation.leadUid);
            if (!lead) {
                logger.warn(`Skipping quotation notification: Lead not found for Lead UID: ${quotation.leadUid}`);
                return;
            }

            if (!lead.notifyWithEmail) {
                logger.info(`Skipping quotation notification: notifyWithEmail is disabled for Lead UID: ${quotation.leadUid}`);
                return;
            }

            if (!lead.email || !lead.email.trim()) {
                logger.warn(`Skipping quotation notification: Customer email is empty for Lead UID: ${quotation.leadUid}`);
                return;
            }

            // 3. Fetch Franchise details
            const franchise = await this.repository.getFranchiseDetails(tenantUid);
            if (!franchise) {
                logger.error(`Failed to send quotation notification: Franchise not found for Tenant UID: ${tenantUid}`);
                return;
            }

            // 4. Calculate total amount using shared quotation pricing calculator
            const items = await this.repository.findItemsByQuotationUid(quotation.uid);
            const packageDetails = quotation.packageUid
                ? await this.repository.findPackagePricingDetails(quotation.packageUid)
                : null;
            const pricing = calculateQuotationPricing({
                hasPackage: Boolean(quotation.packageUid),
                packageRecommendedPrice: packageDetails?.recommendedPrice ?? null,
                packageGst: packageDetails?.gst ?? null,
                items,
                extra: quotation.extra ?? null,
                discount: quotation.discount,
                subsidyData: quotation.subsidyData
            });
            const grandTotal = pricing.grandTotal;

            // Formatter helpers
            const formatDate = (date: Date) => {
                return new Date(date).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric"
                });
            };
            const formatINR = (amount: number) => {
                return "\u20B9" + Number(amount).toLocaleString("en-IN", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                });
            };

            // 5. Send via NotificationService (auto-selects BullMQ or Direct fallback)
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.EMAIL,
                template: NOTIFICATION_TEMPLATE.QUOTATION_GENERATED,
                recipient: lead.email,
                module: "quotation",
                referenceUid: quotation.uid,
                tenantUid,
                createdBy,
                variables: {
                    customer_name: `${lead.firstName} ${lead.lastName || ""}`.trim(),
                    quotation_number: quotation.quotationNumber,
                    quotation_date: formatDate(quotation.createdAt),
                    quotation_amount: formatINR(grandTotal),
                    project_capacity: Number(quotation.systemSize).toString(),
                    valid_until: formatDate(quotation.validTill),
                    company_name: franchise.name,
                    company_logo: franchise.logo || "",
                    company_email: franchise.email || "",
                    company_phone: franchise.mobile || "",
                    quotation_download_link: pdfUrl
                }
            });
        } catch (error) {
            logger.error(`Error in quotation notification dispatch:`, error);
        }
    }

    /**
     * Sends a failure notification to the user who created/triggered the quotation
     * via In-App / Push and Email alerts with lead ID, lead number, customer name, and error details.
     */
    public async sendQuotationFailedNotification(
        tenantUid: string,
        quotationUid: string,
        userUid: string,
        errorMessage: string,
        creationData?: Partial<ICreateQuotationRequest>
    ): Promise<void> {
        try {
            logger.info(`Dispatching quotation failure notification for Quote: ${quotationUid}, User: ${userUid}`);

            // 1. Fetch quotation and lead details
            const quotation = quotationUid && quotationUid !== "N/A" ? await this.repository.findByUid(tenantUid, quotationUid) : null;
            const leadUid = quotation?.leadUid || creationData?.leadUid;
            let leadNumber = "N/A";
            let customerName = "Customer";
            let systemSize = quotation?.systemSize 
                ? `${Number(quotation.systemSize)} kW` 
                : creationData?.systemSize 
                    ? `${Number(creationData.systemSize)} kW` 
                    : "N/A";
            const quotationNumber = quotation?.quotationNumber || (quotationUid !== "N/A" ? quotationUid : "Draft");

            if (leadUid) {
                const lead = await this.repository.getLeadDetails(tenantUid, leadUid);
                if (lead) {
                    leadNumber = lead.leadNumber || lead.uid;
                    customerName = `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Customer";
                    if (systemSize === "N/A" && lead.systemSize) {
                        systemSize = `${Number(lead.systemSize)} kW`;
                    }
                }
            }

            // 2. Fetch User details (the creator)
            const userRepo = new UserRepository(pool);
            const user = await userRepo.getUserByUid(userUid, tenantUid);
            const creatorName = user ? `${user.firstName} ${user.lastName || ""}`.trim() : "Team Member";

            const variables = {
                creator_name: creatorName,
                quotation_number: quotationNumber,
                lead_number: leadNumber,
                customer_name: customerName,
                system_size: systemSize,
                error_message: errorMessage
            };

            // 3. Send In-App & Mobile Push notification
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.QUOTATION_FAILED,
                recipient: userUid,
                module: "quotation",
                referenceUid: quotationUid !== "N/A" ? quotationUid : (leadUid || userUid),
                tenantUid,
                createdBy: userUid,
                variables
            }).catch(err => {
                logger.error(`Failed to send in-app/push notification for quotation failure [UID: ${quotationUid}]:`, err);
            });
        } catch (error) {
            logger.error(`Failed in sendQuotationFailedNotification for Quote ${quotationUid}:`, error);
        }
    }

    private async checkMissingProductDetails(client: PoolClient, productUid: string): Promise<string> {
        const query = `SELECT name, is_deleted FROM products WHERE uid::text = $1 LIMIT 1`;
        const result = await client.query(query, [productUid]);
        if (result.rows.length === 0) {
            return `Product ${productUid} was not found in the product catalog.`;
        }
        const row = result.rows[0];
        if (row.is_deleted === 1 || row.is_deleted === true) {
            return `Product "${row.name}" (${productUid}) has been deleted from the catalog. Please update the package or quotation items.`;
        }
        return `Product details (price or GST) are missing for "${row.name}" (${productUid}).`;
    }
}
