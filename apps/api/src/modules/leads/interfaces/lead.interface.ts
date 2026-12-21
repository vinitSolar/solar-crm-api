export interface ILeadSource {
    id: string;
    uid: string;
    tenantUid: string;
    name: string;
    color: string | null;
    sortOrder: number;
    isDefault: number;
    isReferral: number;
    isActive: number;
    isDeleted: number;
    createdAt: Date;
    updatedAt: Date;
    createdBy: string | null;
    updatedBy: string | null;
    deletedBy: string | null;
}

export interface ILeadStatus {
    id: string;
    uid: string;
    tenantUid: string;
    name: string;
    color: string | null;
    sortOrder: number;
    isDefault: number;
    isClosed: number;
    isDraft: number;
    isActive: number;
    isDeleted: number;
    createdAt: Date;
    updatedAt: Date;
    createdBy: string | null;
    updatedBy: string | null;
    deletedBy: string | null;
}

export interface ILeadStatusHistoryEntry {
    fromStatusUid: string | null;
    toStatusUid: string;
    updatedAt: string;
    updatedBy: string | null;
}

export interface ILead {
    id: string;
    uid: string;
    tenantUid: string;
    leadNumber: string;
    firstName: string;
    lastName: string | null;
    mobileNumber: string;
    alternateNumber: string | null;
    email: string | null;
    address: string | null;
    landmark: string | null;
    locality: string | null;
    state: string;
    city: string;
    pinCode: string | null;
    monthlyBillAmount: number | null;
    consumerAccountNumber?: string | null;
    systemSize: number | null;
    followUpDate: Date | null;
    leadSourceUid: string;
    referredBy?: string | null;
    sourceName?: string | undefined;
    sourceColor?: string | null | undefined;
    sourceSortOrder?: number | undefined;
    sourceIsDefault?: number | undefined;
    sourceIsReferral?: number | undefined;
    sourceIsActive?: number | undefined;
    sourceIsDeleted?: number | undefined;
    statusUid: string;
    statusName?: string | undefined;
    statusColor?: string | null | undefined;
    statusSortOrder?: number | undefined;
    statusIsDefault?: number | undefined;
    statusIsClosed?: number | undefined;
    statusIsDraft?: number | undefined;
    statusIsActive?: number | undefined;
    statusIsDeleted?: number | undefined;
    assignedTo: string | null;
    assignedUserName?: string | null | undefined;
    remarks: string | null;
    isActive: number;
    isDeleted: number;
    createdAt: Date;
    updatedAt: Date;
    createdBy: string | null;
    updatedBy: string | null;
    deletedBy: string | null;
    finalSystemSize?: number | null;
    category?: number | null;
    isQuickLead?: number | null;
    isFollowUp?: number | null;
    followUpCount?: number | null;
    paymentCount?: number | null;
    notifyWithEmail?: number | null;
    notifyWithWhatsapp?: number | null;
    isSurveyDone?: boolean | number | null;
    hasSurvey?: boolean | number | null;
    hasCompletedProject?: boolean | number | null;
    statusHistory?: ILeadStatusHistoryEntry[];
}

export interface ILeadFilter {
    status?: string;
    statusUid?: string;
    leadSourceUid?: string;
    assignedTo?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
    state?: string;
    city?: string;
    isActive?: number;
    isDraft?: number;
    isQuickLead?: number;
    isFollowUp?: number;
}

export interface ICreateLeadSource {
    name: string;
    color?: string;
    sortOrder?: number;
    isDefault?: number;
    isReferral?: number;
}

export interface IUpdateLeadSource extends Partial<ICreateLeadSource> {
    isActive?: number;
}

export interface ICreateLeadStatus {
    name: string;
    color?: string;
    sortOrder?: number;
    isDefault?: number;
    isClosed?: number;
    isDraft?: number;
}

export interface IUpdateLeadStatus extends Partial<ICreateLeadStatus> {
    isActive?: number;
    isDraft?: number;
    isQuickLead?: number;
}

export interface ICreateLead {
    leadNumber?: string;
    firstName: string;
    lastName: string;
    mobileNumber: string;
    alternateNumber?: string;
    email?: string;
    address: string;
    landmark?: string;
    locality?: string;
    state: string;
    city: string;
    pinCode: string;
    monthlyBillAmount?: number;
    consumerAccountNumber?: string | null;
    systemSize: number;
    followUpDate?: Date | string | null;
    leadSourceUid?: string;
    referredBy?: string | null;
    statusUid?: string;
    assignedTo?: string | null;
    remarks?: string;
    isDraft?: boolean | number;
    is_draft?: boolean | number;
    isQuickLead?: boolean | number;
    is_quick_lead?: boolean | number;
    isFollowUp?: boolean | number;
    is_follow_up?: boolean | number;
    followUpReason?: string;
    category?: number;
    notifyWithEmail?: boolean | number;
    notify_with_email?: boolean | number;
    notifyWithWhatsapp?: boolean | number;
    notify_with_whatsapp?: boolean | number;
}

export interface IUpdateLead extends Partial<ICreateLead> {}

export interface ILeadSafe {
    uid: string;
    leadNumber: string;
    firstName: string;
    lastName: string | null;
    mobileNumber: string;
    alternateNumber: string | null;
    email: string | null;
    address: string | null;
    landmark: string | null;
    locality: string | null;
    state: string;
    city: string;
    pinCode: string | null;
    monthlyBillAmount: number | null;
    consumerAccountNumber?: string | null;
    systemSize: number | null;
    followUpDate: Date | null;
    leadSourceUid: string;
    referredBy?: string | null;
    sourceName?: string | undefined;
    statusUid: string;
    statusName?: string | undefined;
    assignedTo: string | null;
    assignedUserName?: string | null | undefined;
    remarks: string | null;
    isActive: number;
    isDeleted: number;
    createdAt: Date;
    leadSource?: ILeadSourceSafe | null;
    leadStatus?: ILeadStatusSafe | null;
    finalSystemSize?: number | null;
    category?: number | null;
    isQuickLead?: number | null;
    isFollowUp?: number | null;
    followUpCount?: number | null;
    paymentCount?: number | null;
    notifyWithEmail?: number | null;
    notifyWithWhatsapp?: number | null;
    isSurveyDone?: boolean | number | null;
    hasSurvey?: boolean | number | null;
    hasCompletedProject?: boolean;
    statusHistory?: ILeadStatusHistoryEntry[];
}

export interface ILeadSourceSafe {
    uid: string;
    name: string;
    color: string | null;
    sortOrder: number;
    isDefault: number;
    isReferral: number;
    isActive: number;
    isDeleted: number;
}

export interface ILeadStatusSafe {
    uid: string;
    name: string;
    color: string | null;
    sortOrder: number;
    isDefault: number;
    isClosed: number;
    isDraft: number;
    isActive: number;
    isDeleted: number;
}

export interface IPaginationQuery {
    page?: number;
    limit?: number;
    search?: string;
    status?: "active" | "deleted" | "all";
    assignedTo?: string;
}

export interface IPaginatedResponse<T> {
    data: T[];
    meta: {
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    };
}


export interface ICursorPaginationQuery {
    limit?: number;
    cursor?: string;
    search?: string;
    status?: "active" | "deleted" | "all";
    statusUid?: string;
    assignedTo?: string;
    leadSourceUid?: string;
    startDate?: string;
    endDate?: string;
    followUpDate?: string;
    city?: string;
    state?: string;
    minCapacity?: number;
    maxCapacity?: number;
    sortBy?: "created_at" | "updated_at" | "first_name" | "system_size";
    sortOrder?: "asc" | "desc";
}

export interface ICursorPaginationMeta {
    nextCursor: string | null;
    hasMore: boolean;
    total?: number;
    allCount?: number;
    statusCounts?: Record<string, number>;
}

export interface ICursorPaginatedResponse<T> {
    data: T[];
    pagination: ICursorPaginationMeta;
}
