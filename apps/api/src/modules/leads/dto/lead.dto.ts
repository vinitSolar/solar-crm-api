import type { 
    ILead, 
    ILeadSafe, 
    ILeadSource, 
    ILeadSourceSafe, 
    ILeadStatus, 
    ILeadStatusSafe 
} from "../interfaces/lead.interface.js";

export function toLeadSafe(lead: ILead): ILeadSafe {
    return {
        uid: lead.uid,
        leadNumber: lead.leadNumber,
        firstName: lead.firstName,
        lastName: lead.lastName,
        mobileNumber: lead.mobileNumber,
        alternateNumber: lead.alternateNumber,
        email: lead.email,
        address: lead.address,
        landmark: lead.landmark,
        locality: lead.locality,
        state: lead.state,
        city: lead.city,
        pinCode: lead.pinCode,
        monthlyBillAmount: lead.monthlyBillAmount ? Number(lead.monthlyBillAmount) : null,
        consumerAccountNumber: lead.consumerAccountNumber || null,
        systemSize: lead.systemSize ? Number(lead.systemSize) : null,
        followUpDate: lead.followUpDate,
        leadSourceUid: lead.leadSourceUid,
        referredBy: lead.referredBy || null,
        sourceName: lead.sourceName,
        statusUid: lead.statusUid,
        statusName: lead.statusName,
        assignedTo: lead.assignedTo,
        assignedUserName: lead.assignedUserName,
        remarks: lead.remarks,
        isActive: lead.isActive,
        isDeleted: lead.isDeleted,
        createdAt: lead.createdAt,
        finalSystemSize: lead.finalSystemSize ? Number(lead.finalSystemSize) : null,
        category: lead.category !== null && lead.category !== undefined ? Number(lead.category) : 1,
        isQuickLead: lead.isQuickLead !== null && lead.isQuickLead !== undefined ? Number(lead.isQuickLead) : 0,
        isFollowUp: lead.isFollowUp !== null && lead.isFollowUp !== undefined ? Number(lead.isFollowUp) : (lead.followUpDate ? 1 : 0),
        followUpCount: lead.followUpCount !== null && lead.followUpCount !== undefined ? Number(lead.followUpCount) : 0,
        paymentCount: lead.paymentCount !== null && lead.paymentCount !== undefined ? Number(lead.paymentCount) : 0,
        notifyWithEmail: lead.notifyWithEmail !== undefined && lead.notifyWithEmail !== null ? Number(lead.notifyWithEmail) : (lead as any).notify_with_email !== undefined && (lead as any).notify_with_email !== null ? Number((lead as any).notify_with_email) : 0,
        notifyWithWhatsapp: lead.notifyWithWhatsapp !== undefined && lead.notifyWithWhatsapp !== null ? Number(lead.notifyWithWhatsapp) : (lead as any).notify_with_whatsapp !== undefined && (lead as any).notify_with_whatsapp !== null ? Number((lead as any).notify_with_whatsapp) : 0,
        isSurveyDone: Boolean(lead.isSurveyDone),
        hasSurvey: Boolean(lead.hasSurvey),
        hasCompletedProject: Boolean(lead.hasCompletedProject),
        statusHistory: Array.isArray(lead.statusHistory) ? lead.statusHistory : [],
        leadSource: lead.leadSourceUid ? {
            uid: lead.leadSourceUid,
            name: lead.sourceName || "",
            color: lead.sourceColor || null,
            sortOrder: lead.sourceSortOrder || 0,
            isDefault: lead.sourceIsDefault || 0,
            isReferral: lead.sourceIsReferral || 0,
            isActive: lead.sourceIsActive || 0,
            isDeleted: lead.sourceIsDeleted || 0,
        } : null,
        leadStatus: lead.statusUid ? {
            uid: lead.statusUid,
            name: lead.statusName || "",
            color: lead.statusColor || null,
            sortOrder: lead.statusSortOrder || 0,
            isDefault: lead.statusIsDefault || 0,
            isClosed: lead.statusIsClosed || 0,
            isDraft: lead.statusIsDraft || 0,
            isActive: lead.statusIsActive || 0,
            isDeleted: lead.statusIsDeleted || 0,
        } : null,
    };
}

export function toLeadSourceSafe(source: ILeadSource): ILeadSourceSafe {
    return {
        uid: source.uid,
        name: source.name,
        color: source.color,
        sortOrder: source.sortOrder,
        isDefault: source.isDefault,
        isReferral: source.isReferral || 0,
        isActive: source.isActive,
        isDeleted: source.isDeleted,
    };
}

export function toLeadStatusSafe(status: ILeadStatus): ILeadStatusSafe {
    return {
        uid: status.uid,
        name: status.name,
        color: status.color,
        sortOrder: status.sortOrder,
        isDefault: status.isDefault,
        isClosed: status.isClosed,
        isDraft: status.isDraft || 0,
        isActive: status.isActive,
        isDeleted: status.isDeleted,
    };
}
