export type QuickSearchMatchKind = "lead" | "project" | "survey" | "followup";

export interface IQuickSearchItem {
    id: string;
    kind: QuickSearchMatchKind;
    leadUid: string;
    projectUid?: string | null;
    projectNumber?: string | null;
    surveyUid?: string | null;
    title: string;
    subtitle: string;
    codeBadge: string | null;
    statusLabel: string | null;
    statusColor: string | null;
    mobileNumber: string | null;
    city: string | null;
    pinCode: string | null;
    systemKw: number | null;
    hasProject?: boolean;
    surveyCount?: number;
    followUpCount?: number;
    scheduledAt?: string | null;
}

export interface ICustomerOverviewLead {
    uid: string;
    leadNumber: string;
    firstName: string;
    lastName: string;
    mobileNumber: string;
    alternateNumber: string;
    email: string;
    address: string;
    landmark: string;
    locality: string;
    city: string;
    state: string;
    pinCode: string;
    consumerAccountNumber: string;
    category: number;
    systemSize: number;
    finalSystemSize: number;
    monthlyBillAmount: number;
    statusName: string;
    statusColor: string;
    sourceName: string;
    sourceColor: string;
    assignedUserName: string;
    referredBy: string;
    remarks: string;
    isDeleted: number;
    createdAt: string;
    updatedAt: string;
}

export interface ICustomerOverviewProject {
    uid: string;
    projectNumber: string;
    projectName: string;
    statusName: string;
    statusColor: string;
    projectManagerName: string;
    projectDate: string | null;
    finalSystemSize: number;
    quotedPrice: number;
    remarks: string;
    totalMilestones: number;
    completedMilestones: number;
    inProgressMilestones: number;
    createdAt: string;
}

export interface ICustomerOverviewFollowUp {
    uid: string;
    followUpDate: string;
    status: string;
    notes: string;
    assignedToName: string;
    isActive: number;
    createdAt: string;
}

export interface ICustomerOverviewSurvey {
    uid: string;
    scheduledAt: string;
    status: number;
    assignedUserName: string;
    remarks: string;
    roofAreaSqft: number | null;
    shading: number | null;
    connectionType: number | null;
    sanctionedLoadKw: number | null;
    recommendedKw: number | null;
    needsStructureExtension: number | null;
    needsOptimizer: number | null;
    optimizerCount: number | null;
    discom: string;
    detailsNotes: string;
    latitude: number | null;
    longitude: number | null;
    createdAt: string;
}

export interface ICustomerOverviewResponse {
    lead: ICustomerOverviewLead;
    projects: ICustomerOverviewProject[];
    followUps: ICustomerOverviewFollowUp[];
    surveys: ICustomerOverviewSurvey[];
}
