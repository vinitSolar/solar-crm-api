import { test } from "node:test";
import assert from "node:assert/strict";
import { generateQuotationHtmlV3 } from "../dist/apps/api/src/modules/quotations/templates/quotation-pdf-v3.template.js";
import { calculateDynamicRuleSubsidy } from "../dist/apps/api/src/modules/state-subsidy-rules/utils/subsidy-calculator.js";

function basePdfData(subsidyData) {
    return {
        franchise: {
            name: "SunSelect Solar",
            code: "SS",
            address: "123 Solar Park",
            city: "Ahmedabad",
            state: "Gujarat",
            phone: "9999999999",
            email: "test@sunselect.in",
            logo: "",
        },
        bankDetails: null,
        customer: {
            firstName: "John",
            lastName: "Doe",
            mobileNumber: "9876543210",
            email: "john@example.com",
            address: "12 MG Road",
            city: "Ahmedabad",
            state: "Gujarat",
            pinCode: "380001",
        },
        quotation: {
            quotationNumber: "QT-0001",
            validTill: "2026-12-31",
            systemSize: 3,
            statusText: "Draft",
            subtotal: 169881,
            gstAmount: 15119,
            grandTotal: 185000,
            discount: 0,
            extra: null,
            packageGst: 8.9,
            packageName: "3 kW Residential Solar Package",
            packageDescription: "Complete 3 kW system",
            packageRecommendedPrice: 185000,
            notes: null,
            createdAt: "2026-11-12",
        },
        items: [
            {
                productName: "440W Mono PERC Panel",
                brandName: "Waaree",
                unitName: "Nos",
                quantity: 7,
                pricePerUnit: 11800,
                gstPercentage: 8.9,
                lineTotal: 82600,
                description: "Solar Panel",
                isExtra: 0,
            },
        ],
        scopeOfWork: [],
        termsConditions: [],
        subsidy: {
            subsidyData,
            netCustomerCost: 107000,
            showSubsidy: subsidyData.length > 0,
        },
    };
}

test("Gujarat top-up rule returns 0 and isEligible=false above 2.18 kW", () => {
    const gujaratRule = {
        uid: "guj-1",
        scheme_name: "Gujarat State Top-Up Subsidy (Surya Gujarat)",
        state_uid: "state-guj",
        state_name: "Gujarat",
        calculation_type: "BENCHMARK_TOPUP",
        calculation_config: {
            calculationType: "BENCHMARK_TOPUP",
            maxEligibleKw: 2.18,
            benchmarkSlabs: [
                { fromKw: 0, toKw: 2, benchmarkRatePerKw: 50000 },
                { fromKw: 2, toKw: 2.18, benchmarkRatePerKw: 45000 },
            ],
            deductCentralSubsidy: true,
            coPayRates: [
                { categories: [1, 2, 3], coPayPercentage: 10 },
                { categories: [4], coPayPercentage: 5 },
            ],
        },
    };

    const ineligible = calculateDynamicRuleSubsidy(gujaratRule, 3, 1, 78000);
    assert.equal(ineligible.amount, 0);
    assert.equal(ineligible.isEligible, false);

    const eligible = calculateDynamicRuleSubsidy(gujaratRule, 2.18, 1, 63240);
    assert.equal(eligible.amount, 34050);
    assert.equal(eligible.isEligible, true);
});

test("PDF v3 omits Gujarat State Top-Up Subsidy row when amount is 0", () => {
    const html = generateQuotationHtmlV3(
        basePdfData([
            { uid: "c1", name: "PM Surya Ghar: Muft Bijli Yojana", amount: 78000 },
            { uid: "g1", name: "Gujarat State Top-Up Subsidy (Surya Gujarat)", amount: 0 },
        ])
    );

    assert.ok(html.includes("PM Surya Ghar: Muft Bijli Yojana"));
    assert.ok(!html.includes("Gujarat State Top-Up Subsidy (Surya Gujarat)"));
});

test("PDF v3 includes Gujarat State Top-Up Subsidy row when amount > 0", () => {
    const html = generateQuotationHtmlV3(
        basePdfData([
            { uid: "c1", name: "PM Surya Ghar: Muft Bijli Yojana", amount: 63240 },
            { uid: "g1", name: "Gujarat State Top-Up Subsidy (Surya Gujarat)", amount: 34050 },
        ])
    );

    assert.ok(html.includes("PM Surya Ghar: Muft Bijli Yojana"));
    assert.ok(html.includes("Gujarat State Top-Up Subsidy (Surya Gujarat)"));
});

test("PDF v3 displays sales executive name under PREPARED BY instead of company name", () => {
    const data = basePdfData([]);
    data.preparedBy = {
        name: "Dharmik Patel",
        phone: "9876543210"
    };

    const html = generateQuotationHtmlV3(data);
    assert.ok(html.includes('<div class="section-title">PREPARED BY</div>'));
    assert.ok(html.includes('<div class="prepared-company">Dharmik Patel</div>'));
    assert.ok(!html.includes('<div class="prepared-company">SunSelect Solar</div>'));
});

test("PDF v3 falls back to franchise name if preparedBy is absent", () => {
    const data = basePdfData([]);
    const html = generateQuotationHtmlV3(data);
    assert.ok(html.includes('<div class="section-title">PREPARED BY</div>'));
    assert.ok(html.includes('<div class="prepared-company">SunSelect Solar</div>'));
});


