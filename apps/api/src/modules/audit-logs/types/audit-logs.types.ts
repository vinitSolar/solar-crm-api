export interface IAuditLog {
    id: number;
    uid: string;
    tenantUid: string | null;
    module: string;
    recordUid: string;
    action: string;
    message: string;
    metadata: Record<string, any> | null;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: Date;
    createdBy: string | null;
    actorName?: string | null;
    actorEmail?: string | null;
    tenantName?: string | null;
}

export interface IAuditLogPayload {
    tenantUid?: string | null | undefined;
    module: string;
    recordUid: string;
    action: string;
    message: string;
    metadata?: Record<string, any> | null | undefined;
    ipAddress?: string | null | undefined;
    userAgent?: string | null | undefined;
    createdBy?: string | null | undefined;
}

export interface IAuditLogUpdatePayload {
    tenantUid?: string | null | undefined;
    module: string;
    recordUid: string;
    oldRecord: Record<string, any>;
    newRecord: Record<string, any>;
    moduleNameLabel?: string | undefined;
    actionByName?: string | undefined;
    ipAddress?: string | null | undefined;
    userAgent?: string | null | undefined;
    createdBy?: string | null | undefined;
    excludeFields?: string[] | undefined;
    fieldLabels?: Record<string, string> | undefined;
}

export interface IAuditLogFilter {
    module?: string | undefined;
    recordUid?: string | undefined;
    tenantUid?: string | undefined;
    createdBy?: string | undefined;
    action?: string | undefined;
    startDate?: string | undefined;
    endDate?: string | undefined;
}

export interface IAuditLogListRequest {
    page?: number | undefined;
    limit?: number | undefined;
    search?: string | undefined;
    filters?: IAuditLogFilter | undefined;
}

export interface IAuditLogFiltersMeta {
    isHeadOffice: boolean;
    modules: string[];
    actions: string[];
    actors: Array<{ uid: string; name: string; email: string }>;
    tenants: Array<{ uid: string; name: string; type: number }>;
}
