export interface IQuotationPricingItemInput {
    productName?: string | null;
    description?: string | null;
    unitName?: string | null;
    quantity: number;
    pricePerUnit?: number | null;
    lineTotal?: number | null;
    gstPercentage?: number | null;
    isExtra?: number | boolean | null;
}

export interface IQuotationPricingExtraInput {
    title?: string | null;
    value?: number | string | null;
    description?: string | null;
    isGstApplied?: boolean | null;
    gstPercentage?: number | null;
}

export interface IQuotationPricingSubsidyInput {
    uid?: string;
    name?: string;
    amount: number;
}

export interface IQuotationPricingInput {
    hasPackage?: boolean;
    packageRecommendedPrice?: number | null;
    packageGst?: number | null;
    items: IQuotationPricingItemInput[];
    extra?: IQuotationPricingExtraInput | null;
    discount?: number | null;
    subsidyData?: IQuotationPricingSubsidyInput[] | null;
}

export interface IQuotationPricingItemBreakdown {
    productName: string;
    description: string | null;
    unitName: string;
    quantity: number;
    gstPercentage: number;
    baseAmount: number;
    gstAmount: number;
    totalAmount: number;
    isExtra: boolean;
}

export interface IQuotationPricingExtraBreakdown {
    title: string;
    description: string | null;
    baseAmount: number;
    gstPercentage: number;
    gstAmount: number;
    totalAmount: number;
}

export interface IQuotationPricingResult {
    hasPackage: boolean;
    packageBaseAmount: number;
    packageGstPercentage: number;
    packageGstAmount: number;
    packageGrossAmount: number;
    standaloneItems: IQuotationPricingItemBreakdown[];
    standaloneBaseTotal: number;
    standaloneGstTotal: number;
    extraItems: IQuotationPricingItemBreakdown[];
    extraItemsBaseTotal: number;
    extraItemsGstTotal: number;
    extraCharge: IQuotationPricingExtraBreakdown | null;
    extraChargeBaseTotal: number;
    extraChargeGstTotal: number;
    subtotal: number;
    gstAmount: number;
    grossTotal: number;
    discount: number;
    grandTotal: number;
    subsidyTotal: number;
    netCustomerCost: number;
}

export function roundCurrency(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Authoritative quotation pricing calculation shared by QuotationService (create/update/email)
 * and PDF templates (v2/v3).
 *
 * Pricing conventions:
 * - `packages.recomended_price` is GST-inclusive (base = Math.round(gross / (1 + gst/100))).
 * - `products.price_per_unit` / `quotation_items.line_total` (extraProducts or standalone products) are GST-exclusive.
 * - `quotation.extra.value` is flat (0 GST) by default; when `isGstApplied` is true it is treated as GST-exclusive.
 * - `grandTotal` is after `discount` and before `subsidyTotal`; `netCustomerCost` is after `subsidyTotal`.
 */
export function calculateQuotationPricing(input: IQuotationPricingInput): IQuotationPricingResult {
    const rawPackagePrice = input.packageRecommendedPrice !== null && input.packageRecommendedPrice !== undefined
        ? Number(input.packageRecommendedPrice)
        : 0;
    const hasPackage = Boolean(input.hasPackage ?? (Number.isFinite(rawPackagePrice) && rawPackagePrice > 0));
    const packageGrossAmount = hasPackage && Number.isFinite(rawPackagePrice) && rawPackagePrice > 0
        ? roundCurrency(rawPackagePrice)
        : 0;
    const packageGstPercentage = hasPackage && input.packageGst !== null && input.packageGst !== undefined && Number(input.packageGst) > 0
        ? Number(input.packageGst)
        : 0;

    let packageBaseAmount = 0;
    let packageGstAmount = 0;
    if (packageGrossAmount > 0) {
        if (packageGstPercentage > 0) {
            packageBaseAmount = Math.round(packageGrossAmount / (1 + packageGstPercentage / 100));
            packageGstAmount = roundCurrency(packageGrossAmount - packageBaseAmount);
        } else {
            packageBaseAmount = packageGrossAmount;
            packageGstAmount = 0;
        }
    }

    const standaloneItems: IQuotationPricingItemBreakdown[] = [];
    const extraItems: IQuotationPricingItemBreakdown[] = [];
    const extraTitlesAdded = new Set<string>();

    for (const item of input.items) {
        const isExtra = Boolean(item.isExtra);
        const quantity = Number(item.quantity) || 0;
        const rawLineTotal = item.lineTotal !== null && item.lineTotal !== undefined
            ? Number(item.lineTotal)
            : quantity * (Number(item.pricePerUnit) || 0);
        const baseAmount = roundCurrency(Number.isFinite(rawLineTotal) ? Math.max(0, rawLineTotal) : 0);
        const gstPercentage = Number(item.gstPercentage) > 0 ? Number(item.gstPercentage) : 0;
        const gstAmount = gstPercentage > 0 ? roundCurrency(baseAmount * (gstPercentage / 100)) : 0;
        const totalAmount = roundCurrency(baseAmount + gstAmount);

        const breakdown: IQuotationPricingItemBreakdown = {
            productName: String(item.productName ?? ""),
            description: item.description ?? null,
            unitName: String(item.unitName ?? "Nos"),
            quantity,
            gstPercentage,
            baseAmount,
            gstAmount,
            totalAmount,
            isExtra
        };

        if (isExtra) {
            if (breakdown.productName.trim()) {
                extraTitlesAdded.add(breakdown.productName.trim().toLowerCase());
            }
            extraItems.push(breakdown);
        } else if (!hasPackage || packageGrossAmount === 0) {
            // Without a package (or when package price is 0/absent), non-extra items are priced individually (GST-exclusive).
            standaloneItems.push(breakdown);
        }
    }

    const standaloneBaseTotal = roundCurrency(standaloneItems.reduce((sum, item) => sum + item.baseAmount, 0));
    const standaloneGstTotal = roundCurrency(standaloneItems.reduce((sum, item) => sum + item.gstAmount, 0));
    const extraItemsBaseTotal = roundCurrency(extraItems.reduce((sum, item) => sum + item.baseAmount, 0));
    const extraItemsGstTotal = roundCurrency(extraItems.reduce((sum, item) => sum + item.gstAmount, 0));

    let extraCharge: IQuotationPricingExtraBreakdown | null = null;
    if (input.extra && input.extra.value !== undefined && input.extra.value !== null && input.extra.value !== "") {
        const rawExtraValue = Number(input.extra.value);
        const normalizedTitle = (input.extra.title || "").trim().toLowerCase();
        const alreadyAdded = Boolean(normalizedTitle && extraTitlesAdded.has(normalizedTitle));

        if (!alreadyAdded && Number.isFinite(rawExtraValue) && rawExtraValue > 0) {
            const baseAmount = roundCurrency(rawExtraValue);
            const isGstApplied = Boolean(input.extra.isGstApplied);
            const gstPercentage = isGstApplied
                ? (Number(input.extra.gstPercentage) > 0 ? Number(input.extra.gstPercentage) : 18)
                : 0;
            const gstAmount = isGstApplied && gstPercentage > 0
                ? roundCurrency(baseAmount * (gstPercentage / 100))
                : 0;

            extraCharge = {
                title: input.extra.title || "Extra Charges",
                description: input.extra.description ?? null,
                baseAmount,
                gstPercentage,
                gstAmount,
                totalAmount: roundCurrency(baseAmount + gstAmount)
            };
        }
    }

    const extraChargeBaseTotal = extraCharge ? extraCharge.baseAmount : 0;
    const extraChargeGstTotal = extraCharge ? extraCharge.gstAmount : 0;

    const subtotal = roundCurrency(packageBaseAmount + standaloneBaseTotal + extraItemsBaseTotal);
    const gstAmount = roundCurrency(packageGstAmount + standaloneGstTotal + extraItemsGstTotal + extraChargeGstTotal);
    const grossTotal = roundCurrency(subtotal + extraChargeBaseTotal + gstAmount);

    const rawDiscount = Number(input.discount) || 0;
    const discount = Math.min(Math.max(0, roundCurrency(rawDiscount)), grossTotal);
    const grandTotal = Math.max(0, roundCurrency(grossTotal - discount));

    const subsidyTotal = roundCurrency(
        (input.subsidyData ?? []).reduce((sum, item) => {
            const amount = Number(item?.amount);
            return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
        }, 0)
    );
    const netCustomerCost = Math.max(0, roundCurrency(grandTotal - subsidyTotal));

    return {
        hasPackage,
        packageBaseAmount,
        packageGstPercentage,
        packageGstAmount,
        packageGrossAmount,
        standaloneItems,
        standaloneBaseTotal,
        standaloneGstTotal,
        extraItems,
        extraItemsBaseTotal,
        extraItemsGstTotal,
        extraCharge,
        extraChargeBaseTotal,
        extraChargeGstTotal,
        subtotal,
        gstAmount,
        grossTotal,
        discount,
        grandTotal,
        subsidyTotal,
        netCustomerCost
    };
}
