import { test } from "node:test";
import assert from "node:assert/strict";
import pool from "../dist/packages/connection.js";
import { storageService } from "../dist/packages/storage/index.js";
import { calculateQuotationPricing } from "../dist/apps/api/src/modules/quotations/utils/quotation-pricing.js";
import { QuotationService } from "../dist/apps/api/src/modules/quotations/services/quotation.service.js";
import { QuotationPdfGenerator } from "../dist/apps/api/src/modules/quotations/services/pdf-generator.service.js";
import { generateQuotationHtmlV3 } from "../dist/apps/api/src/modules/quotations/templates/quotation-pdf-v3.template.js";
import { generateQuotationHtmlV2 } from "../dist/apps/api/src/modules/quotations/templates/quotation-pdf-v2.template.js";
import { notificationService } from "../dist/apps/api/src/modules/notification/index.js";
import { statusEventBus } from "../dist/apps/api/src/modules/automation/index.js";

function formatInrShort(amount) {
    const hasDecimals = amount % 1 !== 0;
    return Number(amount).toLocaleString("en-IN", {
        minimumFractionDigits: hasDecimals ? 2 : 0,
        maximumFractionDigits: 2
    });
}

function formatInrFull(amount) {
    return "₹" + Number(amount).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function buildPdfInput({
    packageName = "3 kW Residential Solar Package",
    packageDescription = "Complete solar package",
    packageRecommendedPrice = null,
    packageGst = null,
    hasPackage = false,
    items = [],
    extra = null,
    discount = 0,
    subsidyData = [],
    pricing
}) {
    return {
        franchise: {
            name: "SunSelect Solar",
            code: "SS",
            address: "123 Solar Park",
            city: "Ahmedabad",
            state: "Gujarat",
            mobile: "9999999999",
            email: "test@sunselect.in",
            logo: ""
        },
        bankDetails: null,
        customer: {
            firstName: "Aarav",
            lastName: "Patel",
            mobileNumber: "9876543210",
            email: "aarav@example.com",
            address: "12 MG Road",
            city: "Ahmedabad",
            state: "Gujarat",
            pinCode: "380001"
        },
        quotation: {
            quotationNumber: "QT-202612040001",
            validTill: "31/12/2026",
            systemSize: 3,
            statusText: "Draft",
            subtotal: pricing.subtotal,
            gstAmount: pricing.gstAmount,
            grandTotal: pricing.grandTotal,
            discount: pricing.discount,
            extra,
            packageGst,
            packageName,
            packageDescription,
            packageRecommendedPrice,
            hasPackage,
            notes: null,
            createdAt: "04/12/2026"
        },
        items,
        scopeOfWork: [],
        termsConditions: [],
        subsidy: {
            subsidyData,
            netCustomerCost: pricing.netCustomerCost,
            showSubsidy: subsidyData.length > 0
        }
    };
}

function createMockQuotationServiceHarness({
    packageRecord = null,
    catalogProducts = [],
    subsidyRules = [],
    existingQuotation = null,
    existingItems = []
} = {}) {
    const savedQuotations = [];
    const updatedPayloads = [];
    let currentQuotation = existingQuotation ? { ...existingQuotation } : null;
    let currentItems = [...existingItems];

    const mockClient = {
        async query() {
            return { rows: [] };
        },
        release() {}
    };

    const mockRepo = {
        async getPoolClient() {
            return mockClient;
        },
        async getLeadDetails(tenantUid, leadUid) {
            return {
                uid: leadUid,
                leadNumber: "LD-001",
                firstName: "Aarav",
                lastName: "Patel",
                mobileNumber: "9876543210",
                email: "aarav@example.com",
                address: "12 MG Road",
                city: "Ahmedabad",
                state: "Gujarat",
                pinCode: "380001",
                systemSize: 3,
                category: 1
            };
        },
        async leadExists() {
            return true;
        },
        async getLastQuotationNumberForDate() {
            return null;
        },
        async findPackagePricingDetails(packageUid) {
            if (packageRecord && packageRecord.uid === packageUid) {
                return { ...packageRecord };
            }
            return null;
        },
        async findProductsByPackageUid() {
            return [];
        },
        async getCatalogProductsDetails(uids) {
            return catalogProducts.filter(p => uids.includes(p.productUid));
        },
        async getActiveSubsidyRulesForState() {
            return subsidyRules;
        },
        async create(_client, tenantUid, payload, createdBy) {
            const row = {
                id: "1",
                uid: "qt-uid-1",
                tenantUid,
                leadUid: payload.leadUid,
                packageUid: payload.packageUid ?? null,
                quotationNumber: payload.quotationNumber,
                systemSize: payload.systemSize,
                subtotal: payload.subtotal,
                gstAmount: payload.gstAmount,
                grandTotal: payload.grandTotal,
                discount: payload.discount,
                subsidyData: payload.subsidyData ?? [],
                netCustomerCost: payload.netCustomerCost,
                extra: payload.extra ?? null,
                validTill: new Date(payload.validTill),
                status: payload.status ?? 0,
                notes: payload.notes ?? null,
                pdfUrl: null,
                pdfPath: null,
                isActive: 1,
                isDeleted: 0,
                createdAt: new Date("2026-12-04T00:00:00Z"),
                updatedAt: new Date("2026-12-04T00:00:00Z"),
                deletedAt: null,
                createdBy,
                updatedBy: createdBy,
                deletedBy: null
            };
            savedQuotations.push(row);
            currentQuotation = row;
            currentItems = [];
            return row;
        },
        async createItem(_client, quotationUid, data, createdBy) {
            const item = {
                id: String(currentItems.length + 1),
                uid: `qi-${currentItems.length + 1}`,
                quotationUid,
                productUid: data.productUid,
                productName: data.productName,
                brandName: data.brandName,
                unitName: data.unitName,
                quantity: data.quantity,
                pricePerUnit: data.pricePerUnit,
                gstPercentage: data.gstPercentage,
                lineTotal: data.lineTotal,
                description: data.description ?? null,
                isExtra: data.isExtra ?? 0,
                isActive: 1,
                isDeleted: 0,
                createdAt: new Date("2026-12-04T00:00:00Z"),
                updatedAt: new Date("2026-12-04T00:00:00Z"),
                deletedAt: null,
                createdBy,
                updatedBy: createdBy,
                deletedBy: null
            };
            currentItems.push(item);
            return item;
        },
        async createScopeOfWorkItem(_client, quotationUid, data) {
            return { uid: "sow-1", quotationUid, ...data, isExtra: data.isExtra ? 1 : 0, isActive: 1, isDeleted: 0, createdAt: new Date(), updatedAt: new Date() };
        },
        async createTermsConditionsItem(_client, quotationUid, data) {
            return { uid: "tc-1", quotationUid, ...data, isActive: 1, isDeleted: 0, createdAt: new Date(), updatedAt: new Date() };
        },
        async findByUid() {
            return currentQuotation;
        },
        async findItemsByQuotationUid() {
            return currentItems;
        },
        async findScopeOfWorkByPackageUid() {
            return [];
        },
        async findScopeOfWorkByQuotationUid() {
            return [{ uid: "sow-1", title: "Scope", value: "Included", sortOrder: 1 }];
        },
        async findTermsConditionsByQuotationUid() {
            return [];
        },
        async update(_client, _tenantUid, _uid, payload) {
            updatedPayloads.push(payload);
            currentQuotation = { ...currentQuotation, ...payload };
            return currentQuotation;
        },
        async deleteItemsByQuotationUid() {
            currentItems = [];
        },
        async deleteScopeOfWorkItemsByQuotationUid() {},
        async deleteTermsConditionsItemsByQuotationUid() {},
        async deactivateOtherQuotations() {},
        async updatePdfInfo() {},
        async getFranchiseDetails() {
            return {
                code: "SS",
                name: "SunSelect Solar",
                logo: null,
                email: "office@sunselect.in",
                mobile: "9999999999",
                address: "123 Solar Park",
                city: "Ahmedabad",
                state: "Gujarat",
                pinCode: "380001"
            };
        }
    };

    const mockSowRepo = {
        async findAllActive() {
            return [];
        },
        async findByUids() {
            return [];
        }
    };

    const mockTcRepo = {
        async findAllActive() {
            return [];
        }
    };

    const mockCustomerHistoryService = {
        async recordQuotationHistory() {}
    };

    const service = new QuotationService({
        repository: mockRepo,
        scopeOfWorkRepo: mockSowRepo,
        termsConditionRepo: mockTcRepo,
        customerHistoryService: mockCustomerHistoryService
    });

    return { service, savedQuotations, updatedPayloads };
}

test("package-only quotation matches across pricing calculator, PDF v3, PDF v2, and email", async () => {
    const pricing = calculateQuotationPricing({
        hasPackage: true,
        packageRecommendedPrice: 185000,
        packageGst: 8.9,
        items: [
            { productName: "440W Panel", quantity: 7, pricePerUnit: 11800, lineTotal: 82600, gstPercentage: 12, isExtra: 0 }
        ]
    });

    assert.equal(pricing.packageBaseAmount, 169881);
    assert.equal(pricing.packageGstAmount, 15119);
    assert.equal(pricing.subtotal, 169881);
    assert.equal(pricing.gstAmount, 15119);
    assert.equal(pricing.grandTotal, 185000);
    assert.equal(pricing.netCustomerCost, 185000);

    const pdfInput = buildPdfInput({
        packageRecommendedPrice: 185000,
        packageGst: 8.9,
        hasPackage: true,
        items: [
            { productName: "440W Panel", brandName: "Waaree", unitName: "Nos", quantity: 7, pricePerUnit: 11800, gstPercentage: 12, lineTotal: 82600, description: null, isExtra: 0 }
        ],
        pricing
    });

    const htmlV3 = generateQuotationHtmlV3(pdfInput);
    const htmlV2 = generateQuotationHtmlV2(pdfInput);

    assert.ok(htmlV3.includes(formatInrShort(169881)));
    assert.ok(htmlV3.includes(formatInrShort(15119)));
    assert.ok(htmlV3.includes(formatInrShort(185000)));
    assert.ok(htmlV2.includes(formatInrFull(185000)));
});

test("package + extra products with GST produces identical ₹3,39,564 across API create, PDF v3/v2, and email", async () => {
    const pkgUid = "11111111-1111-1111-1111-111111111111";
    const panelUid = "22222222-2222-2222-2222-222222222222";
    const extraProdUid = "33333333-3333-3333-3333-333333333333";

    const { service, savedQuotations } = createMockQuotationServiceHarness({
        packageRecord: {
            uid: pkgUid,
            name: "3 kW Residential Package",
            description: "Includes panels and inverter",
            gst: 8.9,
            recommendedPrice: 151000
        },
        catalogProducts: [
            { productUid: panelUid, name: "Solar Panel", brandName: "Waaree", unitName: "Nos", pricePerUnit: 14500, gstPercentage: 12 },
            { productUid: extraProdUid, name: "Elevated Structure", brandName: "Generic", unitName: "Set", pricePerUnit: 159800, gstPercentage: 18 }
        ]
    });

    // Pass deliberately stale/tampered client totals to confirm backend overrides them authoritatively
    const origSetImmediate = globalThis.setImmediate;
    const origEmitEvent = statusEventBus.emitEvent.bind(statusEventBus);
    globalThis.setImmediate = () => 0;
    statusEventBus.emitEvent = () => {};
    let created;
    try {
        created = await service.create("tenant-1", {
            leadUid: "44444444-4444-4444-4444-444444444444",
            systemSize: 3,
            validTill: "2026-12-31",
            packageUid: pkgUid,
            subtotal: 999999,
            gstAmount: 0,
            grandTotal: 310800,
            netCustomerCost: 310800,
            subsidyData: [],
            packageProducts: [{ productUid: panelUid, quantity: 6 }],
            extraProducts: [{ productUid: extraProdUid, quantity: 1 }],
            termsConditions: [{ title: "Payment Terms", description: ["100% advance."] }]
        }, "user-1");
    } finally {
        globalThis.setImmediate = origSetImmediate;
        statusEventBus.emitEvent = origEmitEvent;
    }

    // Verify exact arithmetic:
    // Package 151,000 incl. 8.9% GST => base 138,659 + GST 12,341
    // Extra product 159,800 excl. 18% GST => base 159,800 + GST 28,764
    // Subtotal = 298,459; GST = 41,105; Grand Total = 339,564
    assert.equal(created.subtotal, 298459);
    assert.equal(created.gstAmount, 41105);
    assert.equal(created.grandTotal, 339564);
    assert.equal(created.netCustomerCost, 261564);
    assert.equal(savedQuotations[0].grandTotal, 339564);

    // Check QuotationService.generatePdf passes identical totals into PDF generator & HTML templates
    let capturedPdfData = null;
    const origGenPdf = QuotationPdfGenerator.generatePdfBuffer;
    const origUpload = storageService.uploadFileWithPath.bind(storageService);
    const origGetUrl = storageService.getPublicUrl.bind(storageService);
    const origPoolQuery = pool.query.bind(pool);
    QuotationPdfGenerator.generatePdfBuffer = async (pdfData) => {
        capturedPdfData = pdfData;
        return Buffer.from("%PDF-1.4");
    };
    storageService.uploadFileWithPath = async () => ({ path: "quotations/QT.pdf" });
    storageService.getPublicUrl = (p) => `https://example.com/${p}`;
    pool.query = async () => ({ rows: [] });
    try {
        await service.generatePdf("tenant-1", created.uid, "user-1", "v3");
    } finally {
        QuotationPdfGenerator.generatePdfBuffer = origGenPdf;
        storageService.uploadFileWithPath = origUpload;
        storageService.getPublicUrl = origGetUrl;
        pool.query = origPoolQuery;
    }

    assert.ok(capturedPdfData, "Expected generatePdf to build PDF payload");
    assert.equal(capturedPdfData.quotation.subtotal, 298459);
    assert.equal(capturedPdfData.quotation.gstAmount, 41105);
    assert.equal(capturedPdfData.quotation.grandTotal, 339564);
    assert.equal(capturedPdfData.subsidy.netCustomerCost, 261564);

    const htmlV3 = generateQuotationHtmlV3(capturedPdfData);
    const htmlV2 = generateQuotationHtmlV2(capturedPdfData);
    assert.ok(htmlV3.includes("1,38,659"));
    assert.ok(htmlV3.includes("1,59,800"));
    assert.ok(htmlV3.includes("41,105"));
    assert.ok(htmlV3.includes("3,39,564"));
    assert.ok(htmlV3.includes("2,61,564"));
    assert.ok(!htmlV3.includes("3,10,800"));
    assert.ok(htmlV2.includes("₹3,39,564.00"));
    assert.ok(htmlV2.includes("₹2,61,564.00"));

    // Check email dispatch amount
    let sentEmailArgs = null;
    const origSend = notificationService.send.bind(notificationService);
    notificationService.send = async (payload) => {
        sentEmailArgs = payload;
    };
    try {
        await service.sendQuotationEmailBackground("tenant-1", created.uid, "https://example.com/q.pdf", "user-1");
        assert.ok(sentEmailArgs, "Expected email notification to be dispatched");
        assert.equal(sentEmailArgs.variables.quotation_amount, "₹3,39,564.00");
    } finally {
        notificationService.send = origSend;
    }
});

test("package + quotation.extra with and without isGstApplied matches across calculator and PDFs", () => {
    const withoutGst = calculateQuotationPricing({
        hasPackage: true,
        packageRecommendedPrice: 185000,
        packageGst: 8.9,
        items: [],
        extra: { title: "Site Work", description: "Earthing pit", value: 5000, isGstApplied: false }
    });
    assert.equal(withoutGst.subtotal, 169881);
    assert.equal(withoutGst.extraChargeBaseTotal, 5000);
    assert.equal(withoutGst.gstAmount, 15119);
    assert.equal(withoutGst.grandTotal, 190000);

    const withGst = calculateQuotationPricing({
        hasPackage: true,
        packageRecommendedPrice: 185000,
        packageGst: 8.9,
        items: [],
        extra: { title: "Structure Elevation", value: 5000, isGstApplied: true, gstPercentage: 18 }
    });
    assert.equal(withGst.subtotal, 169881);
    assert.equal(withGst.extraChargeBaseTotal, 5000);
    assert.equal(withGst.extraChargeGstTotal, 900);
    assert.equal(withGst.gstAmount, 16019);
    assert.equal(withGst.grandTotal, 190900);

    const htmlV3WithGst = generateQuotationHtmlV3(buildPdfInput({
        packageRecommendedPrice: 185000,
        packageGst: 8.9,
        hasPackage: true,
        extra: { title: "Structure Elevation", value: 5000, isGstApplied: true, gstPercentage: 18 },
        pricing: withGst
    }));
    assert.ok(htmlV3WithGst.includes("1,90,900"));
    assert.ok(htmlV3WithGst.includes("16,019"));
});

test("special discount and subsidy deduction compute grandTotal before subsidy and netCustomerCost after subsidy", async () => {
    const pkgUid = "11111111-1111-1111-1111-111111111111";
    const panelUid = "22222222-2222-2222-2222-222222222222";
    const { service } = createMockQuotationServiceHarness({
        packageRecord: {
            uid: pkgUid,
            name: "3 kW Package",
            description: "3 kW",
            gst: 8.9,
            recommendedPrice: 185000
        },
        catalogProducts: [
            { productUid: panelUid, name: "Panel", brandName: "Waaree", unitName: "Nos", pricePerUnit: 11800, gstPercentage: 12 }
        ]
    });

    const origSetImmediate = globalThis.setImmediate;
    const origEmitEvent = statusEventBus.emitEvent.bind(statusEventBus);
    globalThis.setImmediate = () => 0;
    statusEventBus.emitEvent = () => {};
    let created;
    let updated;
    try {
        created = await service.create("tenant-1", {
            leadUid: "44444444-4444-4444-4444-444444444444",
            systemSize: 3,
            validTill: "2026-12-31",
            packageUid: pkgUid,
            discount: 10000,
            subsidyData: [{ uid: "55555555-5555-5555-5555-555555555555", name: "PM Surya Ghar", amount: 78000 }],
            packageProducts: [{ productUid: panelUid, quantity: 7 }],
            termsConditions: [{ title: "Payment Terms", description: ["100% advance."] }]
        }, "user-1");

        assert.equal(created.grandTotal, 175000);
        assert.equal(created.netCustomerCost, 97000);

        // Updating extraProducts + discount recalculates authoritatively and tags extra items with isExtra=1
        const extraProdUid = "33333333-3333-3333-3333-333333333333";
        const { service: updateSvc } = createMockQuotationServiceHarness({
            packageRecord: { uid: pkgUid, name: "3 kW Package", description: "3 kW", gst: 8.9, recommendedPrice: 151000 },
            catalogProducts: [
                { productUid: panelUid, name: "Panel", brandName: "Waaree", unitName: "Nos", pricePerUnit: 14500, gstPercentage: 12 },
                { productUid: extraProdUid, name: "Extra Cable", brandName: "Polycab", unitName: "Mtr", pricePerUnit: 10000, gstPercentage: 18 }
            ],
            existingQuotation: {
                uid: "qt-uid-1",
                tenantUid: "tenant-1",
                leadUid: "44444444-4444-4444-4444-444444444444",
                packageUid: pkgUid,
                quotationNumber: "QT-1",
                systemSize: 3,
                subtotal: 138659,
                gstAmount: 12341,
                grandTotal: 151000,
                discount: 0,
                subsidyData: [{ uid: "55555555-5555-5555-5555-555555555555", name: "PM Surya Ghar", amount: 78000 }],
                netCustomerCost: 73000,
                extra: null,
                validTill: new Date("2026-12-31"),
                status: 0,
                notes: null,
                isActive: 1,
                isDeleted: 0,
                createdAt: new Date(),
                updatedAt: new Date()
            },
            existingItems: [
                {
                    uid: "qi-1",
                    quotationUid: "qt-uid-1",
                    productUid: panelUid,
                    productName: "Panel",
                    brandName: "Waaree",
                    unitName: "Nos",
                    quantity: 6,
                    pricePerUnit: 14500,
                    gstPercentage: 12,
                    lineTotal: 87000,
                    description: null,
                    isExtra: 0
                }
            ]
        });

        updated = await updateSvc.update("tenant-1", "qt-uid-1", {
            discount: 5000,
            extraProducts: [{ productUid: extraProdUid, quantity: 1 }]
        }, "user-1");

        // 151,000 + (10,000 + 1,800 GST) - 5,000 discount = 157,800; minus 78,000 subsidy = 79,800
        assert.equal(updated.grandTotal, 157800);
        assert.equal(updated.netCustomerCost, 79800);
        assert.equal(updated.items.find(i => i.productUid === extraProdUid)?.isExtra, 1);
    } finally {
        globalThis.setImmediate = origSetImmediate;
        statusEventBus.emitEvent = origEmitEvent;
    }

    // Discount larger than gross clamps grandTotal & netCustomerCost to 0
    const capped = calculateQuotationPricing({
        hasPackage: true,
        packageRecommendedPrice: 10000,
        packageGst: 0,
        items: [],
        discount: 50000,
        subsidyData: [{ amount: 5000 }]
    });
    assert.equal(capped.discount, 10000);
    assert.equal(capped.grandTotal, 0);
    assert.equal(capped.netCustomerCost, 0);
});

test("standalone products without package compute GST-exclusive line totals consistently", () => {
    const pricing = calculateQuotationPricing({
        hasPackage: false,
        items: [
            { productName: "Panel", quantity: 10, pricePerUnit: 10000, gstPercentage: 12, isExtra: 1 },
            { productName: "Inverter", quantity: 1, pricePerUnit: 40000, gstPercentage: 18, isExtra: 1 }
        ],
        subsidyData: [{ amount: 30000 }]
    });

    // 100,000 * 1.12 + 40,000 * 1.18 = 112,000 + 47,200 = 159,200
    assert.equal(pricing.subtotal, 140000);
    assert.equal(pricing.gstAmount, 19200);
    assert.equal(pricing.grandTotal, 159200);
    assert.equal(pricing.netCustomerCost, 129200);

    const htmlV3 = generateQuotationHtmlV3(buildPdfInput({
        packageName: null,
        packageDescription: null,
        hasPackage: false,
        items: [
            { productName: "Panel", brandName: "Waaree", unitName: "Nos", quantity: 10, pricePerUnit: 10000, gstPercentage: 12, lineTotal: 100000, description: null, isExtra: 1 },
            { productName: "Inverter", brandName: "Waaree", unitName: "Nos", quantity: 1, pricePerUnit: 40000, gstPercentage: 18, lineTotal: 40000, description: null, isExtra: 1 }
        ],
        subsidyData: [{ uid: "s1", name: "Subsidy", amount: 30000 }],
        pricing
    }));
    assert.ok(htmlV3.includes("1,59,200"));
    assert.ok(htmlV3.includes("1,29,200"));
});
