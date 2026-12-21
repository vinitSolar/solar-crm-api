import type { LeadRepository } from "../repositories/lead.repository.js";
import type { LeadSourceRepository } from "../repositories/lead-source.repository.js";
import type { LeadStatusRepository } from "../repositories/lead-status.repository.js";
import type { UserRepository } from "../../users/repositories/user.repository.js";
import type { NoteService } from "../../notes/services/note.service.js";
import type { RoleRepository } from "../../roles/repositories/role.repository.js";
import type { FollowUpRepository } from "../repositories/follow-up.repository.js";
import type { IFollowUp } from "../interfaces/follow-up.interface.js";
import type { ICreateLead, IUpdateLead, ILead, ILeadSafe, IPaginationQuery, IPaginatedResponse, ICursorPaginationQuery, ICursorPaginatedResponse } from "../interfaces/lead.interface.js";
import { toLeadSafe } from "../dto/lead.dto.js";
import { CustomError } from "../../../middlewares/error.middleware.js";
import { LEAD_MESSAGES, LEAD_SOURCE_MESSAGES, LEAD_STATUS_MESSAGES } from "../constants/lead.constants.js";
import { logger } from "@packages/logger/index.js";
import { notificationService, NOTIFICATION_CHANNEL, NOTIFICATION_TEMPLATE, emailProvider } from "../../notification/index.js";
import { statusEventBus, STATUS_EVENTS } from "../../automation/index.js";
import pool from "@packages/connection.js";
import { CustomerHistoryService } from "../../customer-history/index.js";
import * as XLSX from "xlsx";

export class LeadService {
    private readonly repository: LeadRepository;
    private readonly sourceRepository: LeadSourceRepository;
    private readonly statusRepository: LeadStatusRepository;
    private readonly userRepository: UserRepository;
    private readonly noteService: NoteService;
    private readonly roleRepository: RoleRepository;
    private readonly followUpRepository: FollowUpRepository;
    private readonly customerHistoryService: CustomerHistoryService;

    constructor(
        repository: LeadRepository,
        sourceRepository: LeadSourceRepository,
        statusRepository: LeadStatusRepository,
        userRepository: UserRepository,
        noteService: NoteService,
        roleRepository: RoleRepository,
        followUpRepository: FollowUpRepository,
        customerHistoryService?: CustomerHistoryService
    ) {
        this.repository = repository;
        this.sourceRepository = sourceRepository;
        this.statusRepository = statusRepository;
        this.userRepository = userRepository;
        this.noteService = noteService;
        this.roleRepository = roleRepository;
        this.followUpRepository = followUpRepository;
        this.customerHistoryService = customerHistoryService || new CustomerHistoryService(pool);
    }

    async createLead(tenantUid: string, data: ICreateLead, createdBy: string): Promise<ILeadSafe> {
        logger.info("LeadService.createLead", { tenantUid });

        const isQuickLead = Boolean(
            data.isQuickLead === true ||
            data.isQuickLead === 1 ||
            (data as any).isQuickLead === "true" ||
            (data as any).isQuickLead === "1" ||
            (data as any).is_quick_lead === true ||
            (data as any).is_quick_lead === 1
        );

        // Ensure lead source belongs to this tenant if provided
        if (data.leadSourceUid) {
            const leadSource = await this.sourceRepository.getByUid(tenantUid, data.leadSourceUid);
            if (!leadSource) {
                if (isQuickLead || data.isDraft) {
                    logger.warn("Lead source UID not found for tenant, falling back to default source", {
                        tenantUid,
                        requestedSourceUid: data.leadSourceUid,
                    });
                    const allSources = await this.sourceRepository.getAll(tenantUid, "active");
                    const defaultSource = allSources.find((s) => s.isDefault === 1) || allSources[0];
                    if (defaultSource) {
                        data.leadSourceUid = defaultSource.uid;
                    } else {
                        throw new CustomError(LEAD_SOURCE_MESSAGES.NOT_FOUND, 400);
                    }
                } else {
                    throw new CustomError(LEAD_SOURCE_MESSAGES.NOT_FOUND, 400);
                }
            }
        }

        // Ensure assigned user belongs to this tenant if provided
        if (data.assignedTo) {
            const user = await this.userRepository.getUserByUid(data.assignedTo, tenantUid);
            if (!user) {
                throw new CustomError(LEAD_MESSAGES.VALIDATION_FAILED, 400, [
                    {
                        field: "body.assignedTo",
                        message: LEAD_MESSAGES.USER_NOT_FOUND,
                    }
                ]);
            }
        }

        // Fallback for name -> firstName if only name was supplied
        if (!data.firstName && (data as any).name) {
            data.firstName = (data as any).name;
        }

        // Save first name and last name in capital
        if (typeof data.firstName === "string") {
            data.firstName = data.firstName.trim().toUpperCase();
        }
        if (typeof data.lastName === "string") {
            data.lastName = data.lastName.trim().toUpperCase();
        }

        // Only allow numbers for consumer account number
        if (data.consumerAccountNumber !== undefined && data.consumerAccountNumber !== null) {
            const rawConsumer = String(data.consumerAccountNumber).trim();
            if (rawConsumer && !/^\d+$/.test(rawConsumer)) {
                throw new CustomError(LEAD_MESSAGES.INVALID_CONSUMER_NUMBER, 400, [
                    { field: "consumerAccountNumber", message: LEAD_MESSAGES.INVALID_CONSUMER_NUMBER }
                ]);
            }
            data.consumerAccountNumber = rawConsumer ? rawConsumer.replace(/\D/g, "") : null;
        }

        // Check for duplicates in mobileNumber or email (including isDeleted: 1 leads)
        if (data.mobileNumber || data.email) {
            await this.ensureNoDuplicateLead(tenantUid, {
                mobileNumber: data.mobileNumber,
                email: data.email,
            });
        }

        const isDraft = Boolean(
            isQuickLead ||
            data.isDraft === true ||
            data.isDraft === 1 ||
            (data as any).isDraft === "true" ||
            (data as any).isDraft === "1" ||
            (data as any).isDraft === "draft" ||
            (data as any).is_draft === true ||
            (data as any).is_draft === 1 ||
            (data as any).is_draft === "true" ||
            (data as any).is_draft === "1" ||
            (data as any).draft === true ||
            (data as any).draft === 1 ||
            (data as any).draft === "true" ||
            ((data as any).status && String((data as any).status).trim().toLowerCase() === "draft") ||
            ((data as any).statusName && String((data as any).statusName).trim().toLowerCase() === "draft")
        );

        // For Quick Leads / drafts, if leadSourceUid is missing, fallback to default or first active source
        if (!data.leadSourceUid) {
            const allSources = await this.sourceRepository.getAll(tenantUid, "active");
            const defaultSource = allSources.find((s) => s.isDefault === 1) || allSources[0];
            if (defaultSource) {
                data.leadSourceUid = defaultSource.uid;
            }
        }

        let finalStatusUid: string;

        if (isDraft) {
            const draftStatus = await this.statusRepository.getDraft(tenantUid);
            if (!draftStatus) {
                throw new CustomError("No draft lead status found", 400);
            }
            finalStatusUid = draftStatus.uid;
        } else if (data.statusUid) {
            const existingStatus = await this.statusRepository.getByUid(tenantUid, data.statusUid);
            if (!existingStatus) {
                throw new CustomError(LEAD_STATUS_MESSAGES.NOT_FOUND, 400);
            }
            finalStatusUid = existingStatus.uid;
        } else {
            const defaultStatus = await this.statusRepository.getDefault(tenantUid);
            if (!defaultStatus) {
                throw new CustomError("No default lead status found", 400);
            }
            finalStatusUid = defaultStatus.uid;
        }

        try {
            const isFollowUp = Boolean(
                data.isFollowUp === true ||
                data.isFollowUp === 1 ||
                (data as any).isFollowUp === "true" ||
                (data as any).isFollowUp === "1" ||
                (data as any).is_follow_up === true ||
                (data as any).is_follow_up === 1 ||
                Boolean(data.followUpDate && String(data.followUpDate).trim().length > 0)
            );

            const notifyWithEmail = Boolean(
                data.notifyWithEmail === 1 ||
                data.notifyWithEmail === true ||
                (data as any).notifyWithEmail === "1" ||
                (data as any).notifyWithEmail === "true" ||
                (data as any).notify_with_email === 1 ||
                (data as any).notify_with_email === true ||
                (data as any).notify_with_email === "1" ||
                (data as any).notify_with_email === "true"
            );

            const notifyWithWhatsapp = Boolean(
                data.notifyWithWhatsapp === 1 ||
                data.notifyWithWhatsapp === true ||
                (data as any).notifyWithWhatsapp === "1" ||
                (data as any).notifyWithWhatsapp === "true" ||
                (data as any).notify_with_whatsapp === 1 ||
                (data as any).notify_with_whatsapp === true ||
                (data as any).notify_with_whatsapp === "1" ||
                (data as any).notify_with_whatsapp === "true"
            );

            let lead: ILead | null = null;
            for (let attempt = 0; attempt < 3; attempt++) {
                const nextLeadNumber = await this.repository.getNextLeadNumber(tenantUid);
                const createData = {
                    ...data,
                    statusUid: finalStatusUid,
                    leadNumber: nextLeadNumber,
                    isQuickLead: isQuickLead ? 1 : 0,
                    isFollowUp: isFollowUp ? 1 : 0,
                    followUpDate: isFollowUp ? (data.followUpDate || null) : null,
                    notifyWithEmail: notifyWithEmail ? 1 : 0,
                    notifyWithWhatsapp: notifyWithWhatsapp ? 1 : 0,
                };
                try {
                    lead = await this.repository.create(tenantUid, createData, createdBy);
                    break;
                } catch (err: any) {
                    const isLeadNumConflict =
                        err?.code === "23505" &&
                        String(err?.constraint ?? err?.message ?? "").includes("lead_number");
                    if (!isLeadNumConflict || attempt === 2) {
                        throw err;
                    }
                }
            }
            if (!lead) {
                throw new CustomError("Failed to create lead", 500);
            }
            
            const noteContent = (data as any).followUpReason || (data as any).reason || data.remarks;
            if (noteContent && String(noteContent).trim()) {
                await this.noteService.handleIncomingNote(tenantUid, 'lead', lead.uid, String(noteContent).trim(), createdBy);
                lead.remarks = String(noteContent).trim();
            }

            if (isFollowUp && data.followUpDate) {
                await this.followUpRepository.create(
                    tenantUid,
                    {
                        leadUid: lead.uid,
                        followUpDate: data.followUpDate,
                        notes: (noteContent && String(noteContent).trim()) || null,
                        status: "scheduled",
                        assignedTo: lead.assignedTo || null,
                    },
                    createdBy
                ).catch(err => {
                    logger.error("Failed to create follow_up record:", err);
                });
            }

            // Real-time Push Notification to assigned mobile user (Android / iOS)
            if (data.assignedTo && !isDraft) {
                this.sendLeadAssignedPushNotification(tenantUid, lead, data.assignedTo, createdBy).catch(err => {
                    logger.error("Failed to trigger lead assignment push notification:", err);
                });
            }

            // WhatsApp Notification only if notifyWithWhatsapp is true/1
            if (notifyWithWhatsapp && !isDraft) {
                this.sendLeadCreatedWhatsAppNotification(tenantUid, lead, createdBy).catch(err => {
                    logger.error("Failed to trigger lead creation WhatsApp notification:", err);
                });
            }

            // Email Notification only if notifyWithEmail is true/1
            if (notifyWithEmail && !isDraft) {
                this.sendLeadCreatedEmailNotification(tenantUid, lead, createdBy).catch(err => {
                    logger.error("Failed to trigger lead creation email notification:", err);
                });
            }
            
            return toLeadSafe(lead);
        } catch (error) {
            logger.error("LeadService.createLead error", { error });
            throw new CustomError(LEAD_MESSAGES.CREATION_FAILED, 500);
        }
    }

    async getLeadByUid(tenantUid: string, uid: string, includeDeleted = false): Promise<ILeadSafe> {
        const lead = includeDeleted
            ? await this.repository.getByUidWithDeleted(tenantUid, uid)
            : await this.repository.getByUid(tenantUid, uid);
        if (!lead) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }
        return toLeadSafe(lead);
    }

    async getLeadsPaginated(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        query: IPaginationQuery
    ): Promise<IPaginatedResponse<ILeadSafe>> {
        const page = query.page && query.page > 0 ? query.page : 1;
        const limit = query.limit && query.limit > 0 ? query.limit : 10;

        const role = await this.roleRepository.getRoleByUid(roleUid, tenantUid);
        const showAllLeads = role?.show_all_leads === 1;

        // If user does not have show_all_leads = 1, restrict strictly to their assigned leads.
        // If user has show_all_leads = 1, allow viewing all leads or filtering by query.assignedTo.
        const assignedTo = showAllLeads ? query.assignedTo : userUid;

        const result = await this.repository.getPaginated(tenantUid, page, limit, query.search, query.status, assignedTo);

        return {
            data: result.rows.map(toLeadSafe),
            meta: {
                total: result.total,
                page,
                limit,
                totalPages: Math.ceil(result.total / limit),
            },
        };
    }

    async getLeadsCursor(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        query: ICursorPaginationQuery
    ): Promise<ICursorPaginatedResponse<ILeadSafe>> {
        const limit = Math.min(Math.max(Number(query.limit) || 5, 1), 50);

        const role = await this.roleRepository.getRoleByUid(roleUid, tenantUid);
        const showAllLeads = role?.show_all_leads === 1;
        const assignedTo = showAllLeads ? query.assignedTo : userUid;

        let cursorData: { createdAt: Date; id: string } | undefined;
        if (query.cursor) {
            try {
                const decoded = Buffer.from(query.cursor, "base64url").toString("utf8");
                const parsed = JSON.parse(decoded);
                if (parsed.createdAt && parsed.id) {
                    const date = new Date(parsed.createdAt);
                    if (!isNaN(date.getTime())) {
                        cursorData = {
                            createdAt: date,
                            id: String(parsed.id),
                        };
                    }
                }
            } catch (err) {
                logger.warn("Invalid cursor provided, ignoring cursor", { cursor: query.cursor });
            }
        }

        const filters: Parameters<LeadRepository["getLeadsCursor"]>[3] = {};
        if (query.search) filters.search = query.search;
        filters.status = query.status || "active";
        if (query.statusUid) filters.statusUid = query.statusUid;
        if (assignedTo) filters.assignedTo = assignedTo;
        if (query.leadSourceUid) filters.leadSourceUid = query.leadSourceUid;
        if (query.startDate) filters.startDate = query.startDate;
        if (query.endDate) filters.endDate = query.endDate;
        if (query.followUpDate) filters.followUpDate = query.followUpDate;
        if (query.city) filters.city = query.city;
        if (query.state) filters.state = query.state;
        if (query.minCapacity !== undefined) filters.minCapacity = query.minCapacity;
        if (query.maxCapacity !== undefined) filters.maxCapacity = query.maxCapacity;
        filters.sortBy = query.sortBy || "created_at";
        filters.sortOrder = query.sortOrder || "desc";

        const result = await this.repository.getLeadsCursor(tenantUid, limit, cursorData || null, filters);

        let nextCursor: string | null = null;
        if (result.hasMore && result.rows.length > 0) {
            const lastRow = result.rows[result.rows.length - 1];
            if (lastRow) {
                nextCursor = Buffer.from(
                    JSON.stringify({
                        createdAt: lastRow.createdAt,
                        id: String(lastRow.id),
                    })
                ).toString("base64url");
            }
        }

        return {
            data: result.rows.map(toLeadSafe),
            pagination: {
                nextCursor,
                hasMore: result.hasMore,
                ...(cursorData
                    ? {}
                    : {
                          total: result.total,
                          allCount: result.allCount,
                          statusCounts: result.statusCounts,
                      }),
            },
        };
    }


    async getAllLeads(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        status: "active" | "deleted" | "all" = "active"
    ): Promise<ILeadSafe[]> {
        const role = await this.roleRepository.getRoleByUid(roleUid, tenantUid);
        const showAllLeads = role?.show_all_leads === 1;
        const assignedTo = showAllLeads ? undefined : userUid;

        const leads = await this.repository.getAll(tenantUid, status, assignedTo);
        return leads.map(toLeadSafe);
    }

    async updateLead(tenantUid: string, uid: string, data: IUpdateLead, updatedBy: string): Promise<ILeadSafe> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        if (data.leadSourceUid) {
            const leadSource = await this.sourceRepository.getByUid(tenantUid, data.leadSourceUid);
            if (!leadSource) throw new CustomError(LEAD_SOURCE_MESSAGES.NOT_FOUND, 400);
        }

        // Fallback for name -> firstName if only name was supplied
        if (!data.firstName && (data as any).name) {
            data.firstName = (data as any).name;
        }

        // Save first name and last name in capital
        if (typeof data.firstName === "string") {
            data.firstName = data.firstName.trim().toUpperCase();
        }
        if (typeof data.lastName === "string") {
            data.lastName = data.lastName.trim().toUpperCase();
        }

        // Only allow numbers for consumer account number
        if (data.consumerAccountNumber !== undefined && data.consumerAccountNumber !== null) {
            const rawConsumer = String(data.consumerAccountNumber).trim();
            if (rawConsumer && !/^\d+$/.test(rawConsumer)) {
                throw new CustomError(LEAD_MESSAGES.INVALID_CONSUMER_NUMBER, 400, [
                    { field: "consumerAccountNumber", message: LEAD_MESSAGES.INVALID_CONSUMER_NUMBER }
                ]);
            }
            data.consumerAccountNumber = rawConsumer ? rawConsumer.replace(/\D/g, "") : null;
        }

        // Auto-assign draft status when isDraft flag is set
        const isDraft = Boolean(
            data.isDraft === true ||
            data.isDraft === 1 ||
            (data as any).isDraft === "true" ||
            (data as any).isDraft === "1" ||
            (data as any).isDraft === "draft" ||
            (data as any).is_draft === true ||
            (data as any).is_draft === 1 ||
            (data as any).is_draft === "true" ||
            (data as any).is_draft === "1" ||
            (data as any).draft === true ||
            (data as any).draft === 1 ||
            (data as any).draft === "true" ||
            ((data as any).status && String((data as any).status).trim().toLowerCase() === "draft") ||
            ((data as any).statusName && String((data as any).statusName).trim().toLowerCase() === "draft")
        );

        if (isDraft) {
            const draftStatus = await this.statusRepository.getDraft(tenantUid);
            if (!draftStatus) {
                throw new CustomError("No draft lead status found", 400);
            }
            data.statusUid = draftStatus.uid;
        } else if (existing.isQuickLead === 1 || existing.statusIsDraft === 1) {
            data.isQuickLead = 0;
            if (!data.statusUid && existing.statusIsDraft === 1) {
                const defaultStatus = await this.statusRepository.getDefault(tenantUid);
                if (defaultStatus) {
                    data.statusUid = defaultStatus.uid;
                }
            }
        }

        let newStatusName: string | undefined;
        let targetLeadStatus: any = null;
        if (data.statusUid) {
            const leadStatus = await this.statusRepository.getByUid(tenantUid, data.statusUid);
            if (!leadStatus) throw new CustomError(LEAD_STATUS_MESSAGES.NOT_FOUND, 400);
            newStatusName = leadStatus.name;
            targetLeadStatus = leadStatus;
        }

        const previousAssignedTo = existing.assignedTo ? String(existing.assignedTo).trim() : null;
        if (typeof data.assignedTo === "string") {
            data.assignedTo = data.assignedTo.trim() || null;
        }
        const nextAssignedTo = data.assignedTo !== undefined ? (data.assignedTo ?? null) : previousAssignedTo;
        const isReassigned = Boolean(
            nextAssignedTo &&
            (!previousAssignedTo || nextAssignedTo.toLowerCase() !== previousAssignedTo.toLowerCase())
        );
        const wasDraftOrQuickLead = Boolean(existing.statusIsDraft === 1 || existing.isQuickLead === 1);
        const shouldNotifyInitialDraftAssignment = Boolean(
            !isReassigned &&
            wasDraftOrQuickLead &&
            !isDraft &&
            nextAssignedTo
        );
        const shouldSendAssignedNotification = isReassigned || shouldNotifyInitialDraftAssignment;
        const isStatusChanged = Boolean(data.statusUid && data.statusUid !== existing.statusUid);

        if (isReassigned && nextAssignedTo) {
            const user = await this.userRepository.getUserByUid(nextAssignedTo, tenantUid);
            if (!user) {
                throw new CustomError(LEAD_MESSAGES.VALIDATION_FAILED, 400, [
                    {
                        field: "body.assignedTo",
                        message: LEAD_MESSAGES.USER_NOT_FOUND,
                    }
                ]);
            }
        }

        // Check for duplicates when updating mobileNumber or email only if they actually changed
        const cleanExistingMobile = existing.mobileNumber ? existing.mobileNumber.replace(/\D/g, "").slice(-10) : "";
        const cleanNewMobile = data.mobileNumber ? data.mobileNumber.replace(/\D/g, "").slice(-10) : "";
        const isMobileChanged = Boolean(data.mobileNumber !== undefined && cleanNewMobile && cleanNewMobile !== cleanExistingMobile);

        const cleanExistingEmail = existing.email ? existing.email.trim().toLowerCase() : "";
        const cleanNewEmail = data.email ? data.email.trim().toLowerCase() : "";
        const isEmailChanged = Boolean(data.email !== undefined && cleanNewEmail !== cleanExistingEmail);

        if (isMobileChanged || isEmailChanged) {
            await this.ensureNoDuplicateLead(tenantUid, {
                mobileNumber: isMobileChanged ? data.mobileNumber : undefined,
                email: isEmailChanged ? data.email : undefined,
                excludeUid: uid,
            });
        }

        try {
            if (data.isFollowUp !== undefined) {
                data.isFollowUp = (data.isFollowUp === true || data.isFollowUp === 1 || (data as any).isFollowUp === "1") ? 1 : 0;
            } else if (data.followUpDate !== undefined) {
                data.isFollowUp = data.followUpDate ? 1 : 0;
            }

            const noteContent = (data as any).followUpReason || (data as any).reason || data.remarks;
            if (noteContent !== undefined && String(noteContent).trim()) {
                await this.noteService.handleIncomingNote(tenantUid, 'lead', uid, String(noteContent).trim(), updatedBy);
                data.remarks = String(noteContent).trim();
            }

            const updated = await this.repository.update(tenantUid, uid, data, updatedBy);
            if (!updated) {
                throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
            }
            if (noteContent !== undefined && String(noteContent).trim()) {
                updated.remarks = String(noteContent).trim();
            }

            // Sync follow_ups table
            if (data.followUpDate && String(data.followUpDate).trim().length > 0) {
                await this.followUpRepository.create(
                    tenantUid,
                    {
                        leadUid: uid,
                        followUpDate: data.followUpDate,
                        notes: (noteContent !== undefined && String(noteContent).trim()) || updated.remarks || null,
                        status: "scheduled",
                        assignedTo: updated.assignedTo || null,
                    },
                    updatedBy
                ).catch(err => {
                    logger.error("Failed to sync follow_up record on lead update:", err);
                });
            } else if (data.isFollowUp === 0 || (data.followUpDate !== undefined && !data.followUpDate)) {
                await this.followUpRepository.completeFollowUp(
                    tenantUid,
                    uid,
                    (noteContent !== undefined && String(noteContent).trim()) || "Completed",
                    updatedBy
                ).catch(err => {
                    logger.error("Failed to complete follow_up record on lead update:", err);
                });
            }

            // Real-time Push Notification to newly assigned mobile user (or un-notified draft/quick lead assignee)
            if (shouldSendAssignedNotification && updated.assignedTo) {
                this.sendLeadAssignedPushNotification(tenantUid, updated, updated.assignedTo, updatedBy).catch(err => {
                    logger.error("Failed to trigger lead reassignment push notification:", err);
                });
            }

            // Real-time Push Notification for status changes
            if (isStatusChanged && updated.assignedTo && newStatusName) {
                this.sendLeadStatusChangedPushNotification(tenantUid, updated, newStatusName, updated.assignedTo, updatedBy).catch(err => {
                    logger.error("Failed to trigger lead status change push notification:", err);
                });
            }

            // FCM Push Notification to assigned user for lead update (if not a draft)
            if (updated.assignedTo && !updated.statusIsDraft && !shouldSendAssignedNotification && !isStatusChanged) {
                this.sendLeadUpdatedPushNotification(tenantUid, updated, updated.assignedTo, updatedBy).catch(err => {
                    logger.error("Failed to trigger lead update push notification:", err);
                });
            }

            // WhatsApp Notification to customer for lead update (only if notifyWithWhatsapp is true/1 and not a draft)
            if (Boolean(updated.notifyWithWhatsapp) && !updated.statusIsDraft) {
                this.sendLeadUpdatedWhatsAppNotification(
                    tenantUid,
                    updated,
                    { statusName: newStatusName, isStatusChanged },
                    updatedBy
                ).catch(err => {
                    logger.error("Failed to trigger lead update WhatsApp notification:", err);
                });
            }

            // If moved to a closed state (Won / Lost / Closed), update customer history with full project and payment data
            if (targetLeadStatus) {
                const isClosedStatus = Boolean(
                    targetLeadStatus.isClosed === 1 ||
                    String(targetLeadStatus.name).trim().toLowerCase() === "won" ||
                    String(targetLeadStatus.name).trim().toLowerCase() === "lost" ||
                    String(targetLeadStatus.name).trim().toLowerCase().includes("closed")
                );
                if (isClosedStatus) {
                    this.customerHistoryService.recordLeadClosedHistory(
                        tenantUid,
                        uid,
                        targetLeadStatus.name,
                        updatedBy,
                        data.remarks
                    ).catch(err => {
                        logger.error(`Failed to record customer closed history for lead ${uid}:`, err);
                    });
                }
            }

            return toLeadSafe(updated);
        } catch (error) {
            logger.error("LeadService.updateLead error", { error });
            throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
        }
    }

    async bulkAssignLeads(
        tenantUid: string,
        leadUids: string[],
        assignedTo: string,
        updatedBy: string
    ): Promise<{ updatedCount: number; assignedTo: string }> {
        const assignee = await this.userRepository.getUserByUid(assignedTo, tenantUid);
        if (!assignee) {
            throw new CustomError("Selected assignee not found", 404);
        }
        const updatedCount = await this.repository.bulkAssign(tenantUid, leadUids, assignedTo, updatedBy);
        return { updatedCount, assignedTo };
    }

    async changeLeadStatus(tenantUid: string, uid: string, statusUid: string, updatedBy: string): Promise<ILeadSafe> {
        const existing = await this.repository.getByUidWithDeleted(tenantUid, uid);
        if (!existing) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        const leadStatus = await this.statusRepository.getByUid(tenantUid, statusUid);
        if (!leadStatus) throw new CustomError(LEAD_STATUS_MESSAGES.NOT_FOUND, 400);

        const normalizedTargetName = String(leadStatus.name).trim().toLowerCase();
        const isTargetDraft = leadStatus.isDraft === 1 || normalizedTargetName === "draft";
        const isTargetArchive = normalizedTargetName === "archive" || normalizedTargetName === "archived";

        // Restriction: Without completing all 4 required creation steps, status cannot be changed to active non-draft stages
        if (!isTargetDraft && !isTargetArchive) {
            const missing: string[] = [];
            if (!existing.firstName || existing.firstName.trim().length < 2) missing.push("First Name");
            const cleanPhone = (existing.mobileNumber || "").replace(/\D/g, "").slice(-10);
            if (!/^[6-9][0-9]{9}$/.test(cleanPhone)) missing.push("10-digit Mobile Number");
            if (!existing.leadSourceUid) missing.push("Lead Source");
            if (!existing.address || existing.address.trim().length < 3) missing.push("Address (min 3 chars)");
            const pin = (existing.pinCode || "").trim();
            if (!/^[1-9][0-9]{5}$/.test(pin) || pin === "000000") missing.push("Valid 6-digit Pin Code");
            if (!existing.state || !existing.state.trim()) missing.push("State");
            if (!existing.city || !existing.city.trim()) missing.push("City");
            const bill = Number(existing.monthlyBillAmount);
            if (existing.monthlyBillAmount === null || existing.monthlyBillAmount === undefined || isNaN(bill) || bill < 0) missing.push("Monthly Bill Amount");
            const size = Number(existing.systemSize);
            if (existing.systemSize === null || existing.systemSize === undefined || isNaN(size) || size <= 0) missing.push("Recommended System Size");
            if (!existing.assignedTo) missing.push("Assigned Salesperson");

            if (missing.length > 0) {
                throw new CustomError(
                    `Cannot change status. Please complete all required lead creation fields (4 steps) first: ${missing.join(", ")}`,
                    400,
                    missing.map(f => ({ field: f, message: `${f} is required` }))
                );
            }
        }

        try {
            if (isTargetArchive) {
                if (existing.isDeleted === 0) {
                    const archived = await this.repository.softDelete(tenantUid, uid, updatedBy, statusUid);
                    if (!archived) {
                        throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
                    }
                } else if (existing.statusUid !== statusUid) {
                    await this.repository.update(tenantUid, uid, { statusUid }, updatedBy);
                }

                const archivedLead = await this.repository.getByUidWithDeleted(tenantUid, uid);
                if (!archivedLead) {
                    throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
                }
                return toLeadSafe(archivedLead);
            }

            let updated: ILead | null = null;
            if (existing.isDeleted === 1) {
                const restored = await this.repository.restore(tenantUid, uid, updatedBy, statusUid);
                if (!restored) {
                    throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
                }
                updated = await this.repository.getByUid(tenantUid, uid);
            } else {
                const updatePayload: any = { statusUid };
                if (existing.isQuickLead === 1 && !isTargetDraft) {
                    updatePayload.isQuickLead = 0;
                }
                updated = await this.repository.update(tenantUid, uid, updatePayload, updatedBy);
            }
            if (!updated) {
                throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
            }

            // Push Notification for status change
            if (updated.assignedTo) {
                this.sendLeadStatusChangedPushNotification(tenantUid, updated, leadStatus.name, updated.assignedTo, updatedBy).catch(err => {
                    logger.error("Failed to trigger lead status change push notification:", err);
                });
            }

            // WhatsApp Notification to customer for status change (only if notifyWithWhatsapp is true/1 and not a draft)
            if (Boolean(updated.notifyWithWhatsapp) && !updated.statusIsDraft) {
                this.sendLeadUpdatedWhatsAppNotification(
                    tenantUid,
                    updated,
                    { statusName: leadStatus.name, isStatusChanged: true },
                    updatedBy
                ).catch(err => {
                    logger.error("Failed to trigger lead status change WhatsApp notification:", err);
                });
            }

            // If moved to a closed state (Won / Lost / Closed), update customer history with full project and payment data
            const isClosedStatus = Boolean(
                leadStatus.isClosed === 1 ||
                String(leadStatus.name).trim().toLowerCase() === "won" ||
                String(leadStatus.name).trim().toLowerCase() === "lost" ||
                String(leadStatus.name).trim().toLowerCase().includes("closed")
            );
            if (isClosedStatus) {
                this.customerHistoryService.recordLeadClosedHistory(
                    tenantUid,
                    uid,
                    leadStatus.name,
                    updatedBy,
                    existing.remarks
                ).catch(err => {
                    logger.error(`Failed to record customer closed history for lead ${uid}:`, err);
                });
            }

            return toLeadSafe(updated);
        } catch (error) {
            logger.error("LeadService.changeLeadStatus error", { error });
            throw new CustomError(LEAD_MESSAGES.UPDATE_FAILED, 500);
        }
    }

    async archiveLead(tenantUid: string, uid: string, deletedBy: string): Promise<void> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        const archiveStatus = await this.statusRepository.getArchive(tenantUid);
        const success = await this.repository.softDelete(tenantUid, uid, deletedBy, archiveStatus.uid);
        if (!success) {
            throw new CustomError(LEAD_MESSAGES.DELETE_FAILED, 500);
        }
    }

    async deleteLead(tenantUid: string, uid: string, deletedBy: string): Promise<void> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        const success = await this.repository.softDelete(tenantUid, uid, deletedBy);
        if (!success) {
            throw new CustomError(LEAD_MESSAGES.DELETE_FAILED, 500);
        }
    }

    async hardDeleteLead(tenantUid: string, uid: string): Promise<void> {
        const existing = await this.repository.getByUidWithDeleted(tenantUid, uid);
        if (!existing) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        const success = await this.repository.hardDelete(tenantUid, uid);
        if (!success) {
            throw new CustomError(LEAD_MESSAGES.DELETE_FAILED, 500);
        }
    }

    async restoreLead(tenantUid: string, uid: string, updatedBy: string): Promise<void> {
        const existing = await this.repository.getByUidWithDeleted(tenantUid, uid);
        let restoredStatusUid: string | undefined;
        if (existing) {
            const currentStatusName = String(existing.statusName || "").trim().toLowerCase();
            if (currentStatusName === "archive" || currentStatusName === "archived") {
                const allStatuses = await this.statusRepository.getAll(tenantUid, "active");
                const activeStatusMap = new Map(allStatuses.map((s) => [s.uid, s]));
                const isArchive = (name?: string | null) => {
                    const normalized = String(name || "").trim().toLowerCase();
                    return normalized === "archive" || normalized === "archived";
                };

                const history = Array.isArray(existing.statusHistory) ? existing.statusHistory : [];
                for (let i = history.length - 1; i >= 0; i--) {
                    const entry = history[i];
                    const candidateUid = entry?.toStatusUid;
                    if (candidateUid) {
                        const candidateStatus = activeStatusMap.get(candidateUid);
                        if (candidateStatus && !isArchive(candidateStatus.name)) {
                            restoredStatusUid = candidateUid;
                            break;
                        }
                    }
                    const fromUid = entry?.fromStatusUid;
                    if (fromUid) {
                        const fromStatus = activeStatusMap.get(fromUid);
                        if (fromStatus && !isArchive(fromStatus.name)) {
                            restoredStatusUid = fromUid;
                            break;
                        }
                    }
                }

                if (!restoredStatusUid) {
                    const defaultStatus = await this.statusRepository.getDefault(tenantUid);
                    if (defaultStatus) {
                        restoredStatusUid = defaultStatus.uid;
                    }
                }
            }
        }

        const success = await this.repository.restore(tenantUid, uid, updatedBy, restoredStatusUid);
        if (!success) {
            throw new CustomError(LEAD_MESSAGES.RESTORE_FAILED, 404);
        }
    }

    /**
     * Helper to dispatch real-time FCM Push Notification to assigned mobile device(s)
     */
    private async sendLeadAssignedPushNotification(
        tenantUid: string,
        lead: any,
        assignedUserUid: string,
        createdBy?: string
    ): Promise<void> {
        try {
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.LEAD_ASSIGNED,
                recipient: assignedUserUid,
                module: "lead",
                referenceUid: lead.uid,
                tenantUid,
                createdBy: createdBy || "SYSTEM",
                variables: {
                    lead_number: lead.leadNumber || "Lead",
                    customer_name: `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Customer",
                    system_size: lead.systemSize ? `${lead.systemSize} kW` : "",
                    city: lead.city || "",
                    lead_uid: lead.uid,
                }
            });
        } catch (err) {
            logger.error("Error dispatching lead assigned push notification:", err);
        }
    }

    /**
     * Helper to dispatch real-time FCM Push Notification when lead status changes
     */
    private async sendLeadStatusChangedPushNotification(
        tenantUid: string,
        lead: any,
        statusName: string,
        recipientUserUid: string,
        createdBy?: string
    ): Promise<void> {
        try {
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.LEAD_STATUS_CHANGED,
                recipient: recipientUserUid,
                module: "lead",
                referenceUid: lead.uid,
                tenantUid,
                createdBy: createdBy || "SYSTEM",
                variables: {
                    lead_number: lead.leadNumber || "Lead",
                    customer_name: `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Customer",
                    status_name: statusName,
                    lead_uid: lead.uid,
                }
            });
        } catch (err) {
            logger.error("Error dispatching lead status changed push notification:", err);
        }
    }

    /**
     * Helper to dispatch real-time FCM Push Notification when lead details are updated
     */
    private async sendLeadUpdatedPushNotification(
        tenantUid: string,
        lead: any,
        recipientUserUid: string,
        updatedBy?: string
    ): Promise<void> {
        try {
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.LEAD_UPDATED,
                recipient: recipientUserUid,
                module: "lead",
                referenceUid: lead.uid,
                tenantUid,
                createdBy: updatedBy || "SYSTEM",
                variables: {
                    lead_number: lead.leadNumber || "Lead",
                    customer_name: `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Customer",
                    city: lead.city || "",
                    lead_uid: lead.uid,
                }
            });
        } catch (err) {
            logger.error("Error dispatching lead updated push notification:", err);
        }
    }

    /**
     * Helper to dispatch WhatsApp notification to customer when lead is created
     */
    private async sendLeadCreatedWhatsAppNotification(
        tenantUid: string,
        lead: any,
        createdBy?: string
    ): Promise<void> {
        try {
            if (!lead.mobileNumber) return;

            const customerName = `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Customer";
            const leadNum = lead.leadNumber || "your lead";

            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.WHATSAPP,
                template: NOTIFICATION_TEMPLATE.LEAD_CREATED_WHATSAPP,
                recipient: lead.mobileNumber,
                module: "lead",
                referenceUid: lead.uid,
                tenantUid,
                createdBy: createdBy || "SYSTEM",
                variables: {
                    customer_name: customerName,
                    lead_number: leadNum,
                    text: `Hello ${customerName}! Your lead (${leadNum}) has been created successfully with SunSelect Solar. Our team will contact you shortly. Thank you!`
                }
            });
        } catch (err) {
            logger.error("Error dispatching lead created WhatsApp notification:", err);
        }
    }

    /**
     * Helper to dispatch email notification to customer when lead is created and notifyWithEmail is true (1)
     */
    private async sendLeadCreatedEmailNotification(
        tenantUid: string,
        lead: any,
        createdBy?: string
    ): Promise<void> {
        try {
            if (!lead.email || !String(lead.email).trim()) {
                logger.info("Lead creation email skipped: No customer email provided for lead", { leadUid: lead.uid });
                return;
            }

            const customerName = `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Valued Customer";
            const leadNum = lead.leadNumber || "Lead";
            const subject = `Welcome to SunSelect Solar - Lead Created (${leadNum})`;
            const html = `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #1e293b; background-color: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0;">
                    <h2 style="color: #0f172a; margin-top: 0;">Welcome to SunSelect Solar</h2>
                    <p>Dear <strong>${customerName}</strong>,</p>
                    <p>Your solar consultation inquiry has been successfully registered with us.</p>
                    <div style="background-color: #f8fafc; border-left: 4px solid #f59e0b; padding: 16px; margin: 20px 0; border-radius: 4px;">
                        <p style="margin: 4px 0;"><strong>Lead Number:</strong> ${leadNum}</p>
                        ${lead.systemSize ? `<p style="margin: 4px 0;"><strong>Proposed System Size:</strong> ${lead.systemSize} kW</p>` : ""}
                        ${lead.city ? `<p style="margin: 4px 0;"><strong>Location:</strong> ${lead.city}${lead.state ? `, ${lead.state}` : ""}</p>` : ""}
                    </div>
                    <p>Our solar engineering specialist will review your requirements and reach out to you shortly.</p>
                    <p style="margin-top: 24px; color: #64748b; font-size: 13px;">Warm regards,<br/><strong>SunSelect Solar Team</strong></p>
                </div>
            `;

            await emailProvider.sendEmail(lead.email.trim(), subject, html);
            logger.info("Lead created email notification sent successfully", { leadUid: lead.uid, to: lead.email });
        } catch (err) {
            logger.error("Error dispatching lead created email notification:", err);
        }
    }

    /**
     * Helper to dispatch WhatsApp notification to customer when lead details or status are updated
     */
    private async sendLeadUpdatedWhatsAppNotification(
        tenantUid: string,
        lead: any,
        updateDetails?: { statusName?: string | undefined; isStatusChanged?: boolean | undefined },
        updatedBy?: string
    ): Promise<void> {
        try {
            if (!lead.mobileNumber) return;

            const customerName = `${lead.firstName || ""} ${lead.lastName || ""}`.trim() || "Customer";
            const leadNum = lead.leadNumber || "your lead";

            let messageText: string;
            if (updateDetails?.isStatusChanged && updateDetails.statusName) {
                messageText = `Hello ${customerName}! Your lead (${leadNum}) status has been updated to "${updateDetails.statusName}" with SunSelect Solar. Thank you!`;
            } else {
                messageText = `Hello ${customerName}! Your lead (${leadNum}) details have been updated successfully with SunSelect Solar. Thank you!`;
            }

            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.WHATSAPP,
                template: NOTIFICATION_TEMPLATE.LEAD_UPDATED_WHATSAPP,
                recipient: lead.mobileNumber,
                module: "lead",
                referenceUid: lead.uid,
                tenantUid,
                createdBy: updatedBy || "SYSTEM",
                variables: {
                    customer_name: customerName,
                    lead_number: leadNum,
                    status_name: updateDetails?.statusName || lead.statusName || "",
                    text: messageText
                }
            });
        } catch (err) {
            logger.error("Error dispatching lead updated WhatsApp notification:", err);
        }
    }

    /** Reject lead creation/update when mobile number or email matches any existing (or deleted) lead. */
    private async ensureNoDuplicateLead(
        tenantUid: string,
        params: {
            mobileNumber?: string | null | undefined;
            email?: string | null | undefined;
            excludeUid?: string | null | undefined;
        }
    ): Promise<void> {
        const duplicates = await this.repository.findDuplicates(tenantUid, params);
        const duplicateErrors: Array<{ field: string; message: string }> = [];

        if (params.mobileNumber && duplicates.mobileExists) {
            duplicateErrors.push({
                field: "mobileNumber",
                message: LEAD_MESSAGES.MOBILE_ALREADY_EXISTS,
            });
        }
        if (params.email && duplicates.emailExists) {
            duplicateErrors.push({
                field: "email",
                message: LEAD_MESSAGES.EMAIL_ALREADY_EXISTS,
            });
        }

        if (duplicateErrors.length > 0) {
            throw new CustomError(duplicateErrors[0]!.message, 400, duplicateErrors);
        }
    }

    async checkDuplicateLead(
        tenantUid: string,
        params: {
            mobileNumber?: string | null | undefined;
            email?: string | null | undefined;
            excludeUid?: string | null | undefined;
        }
    ) {
        return await this.repository.findDuplicates(tenantUid, params);
    }

    async getFollowUps(tenantUid: string, leadUid: string): Promise<IFollowUp[]> {
        const history = await this.followUpRepository.getHistoryByLeadUid(tenantUid, leadUid);
        if (history.length > 0) {
            return history;
        }

        // If no records in follow_ups table, check if the lead itself has a follow-up date
        const lead = await this.repository.getByUid(tenantUid, leadUid);
        if (lead && lead.followUpDate) {
            try {
                const created = await this.followUpRepository.create(
                    tenantUid,
                    {
                        leadUid: lead.uid,
                        followUpDate: lead.followUpDate,
                        notes: lead.remarks || null,
                        status: "scheduled",
                        assignedTo: lead.assignedTo || null,
                    },
                    lead.createdBy || "SYSTEM"
                );
                if (created) {
                    return [created];
                }
            } catch (err) {
                logger.warn("Could not auto-create follow_up from lead.followUpDate:", err);
            }

            return [{
                id: 0,
                uid: `fu-${lead.uid}`,
                tenantUid,
                leadUid: lead.uid,
                followUpDate: lead.followUpDate as any,
                status: "scheduled",
                notes: lead.remarks || null,
                assignedTo: lead.assignedTo || null,
                isActive: 1,
                isDeleted: 0,
                createdAt: lead.createdAt as any,
                updatedAt: lead.updatedAt as any,
                createdBy: lead.createdBy || null,
                assignedToName: (lead as any).assignedToName || null,
                createdByName: (lead as any).createdByName || "Team member",
            } as any];
        }

        return [];
    }

    async scheduleFollowUp(
        tenantUid: string,
        leadUid: string,
        data: { followUpDate: Date | string; notes?: string; assignedTo?: string; statusUid?: string },
        userId: string
    ): Promise<IFollowUp> {
        const lead = await this.repository.getByUid(tenantUid, leadUid);
        if (!lead) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        const targetDate = new Date(data.followUpDate);
        if (isNaN(targetDate.getTime())) {
            throw new CustomError("Invalid follow-up date and time.", 400);
        }

        const targetMinutes = Math.floor(targetDate.getTime() / 60000);

        // Check if this lead already has an active follow-up at the exact same minute
        const activeFollowUp = await this.followUpRepository.getActiveByLeadUid(tenantUid, leadUid);
        if (activeFollowUp && activeFollowUp.status === "scheduled" && activeFollowUp.followUpDate) {
            const activeMinutes = Math.floor(new Date(activeFollowUp.followUpDate).getTime() / 60000);
            if (activeMinutes === targetMinutes) {
                throw new CustomError(
                    "A follow-up is already scheduled for this exact date and time. Same date is acceptable, but please choose a different time.",
                    400
                );
            }
        }

        const followUp = await this.followUpRepository.create(
            tenantUid,
            {
                leadUid,
                followUpDate: data.followUpDate,
                notes: data.notes || null,
                status: "scheduled",
                assignedTo: data.assignedTo || lead.assignedTo || null,
            },
            userId
        );

        // Also sync lead record for consistency
        await this.repository.update(
            tenantUid,
            leadUid,
            {
                followUpDate: data.followUpDate,
                isFollowUp: 1,
                remarks: (data.notes || lead.remarks) || "",
                ...(data.statusUid ? { statusUid: data.statusUid } : {}),
            },
            userId
        );

        // Emit Follow-up Scheduled event for automated lead status progression
        statusEventBus.emitEvent(STATUS_EVENTS.FOLLOWUP_SCHEDULED, {
            tenantUid,
            actorUid: userId,
            entityType: "lead",
            entityUid: leadUid,
        });

        return followUp;
    }

    async completeFollowUp(
        tenantUid: string,
        leadUid: string,
        notes?: string,
        userId?: string
    ): Promise<IFollowUp | null> {
        const lead = await this.repository.getByUid(tenantUid, leadUid);
        if (!lead) {
            throw new CustomError(LEAD_MESSAGES.NOT_FOUND, 404);
        }

        const completed = await this.followUpRepository.completeFollowUp(
            tenantUid,
            leadUid,
            notes,
            userId
        );

        // Also sync lead record
        await this.repository.update(
            tenantUid,
            leadUid,
            {
                followUpDate: null,
                isFollowUp: 0,
            },
            userId || "SYSTEM"
        );

        return completed;
    }

    async getActiveFollowUps(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        assignedToFilter?: string
    ): Promise<any[]> {
        const role = await this.roleRepository.getRoleByUid(roleUid, tenantUid);
        const showAllLeads = role?.show_all_leads === 1;
        const assignedTo = assignedToFilter || (!showAllLeads ? userUid : undefined);

        return this.followUpRepository.getActiveFollowUps(tenantUid, assignedTo);
    }

    async checkScheduleConflict(
        tenantUid: string,
        followUpDate: Date | string,
        excludeLeadUid?: string | null,
        assignedTo?: string | null
    ) {
        return this.followUpRepository.findConflict(tenantUid, followUpDate, excludeLeadUid, assignedTo);
    }

    async exportLeadsExcel(
        tenantUid: string,
        userUid: string,
        roleUid: string,
        query: {
            mode?: "filtered" | "all";
            search?: string;
            statusUid?: string;
            leadSourceName?: string;
            leadSourceUid?: string;
            assignedTo?: string;
            location?: string;
            minCapacity?: number;
            maxCapacity?: number;
            startDate?: string;
            endDate?: string;
            sortBy?: "newest_first" | "recently_updated" | "oldest_first" | "name_asc" | "name_desc" | "capacity_desc" | "capacity_asc";
        }
    ): Promise<{ buffer: Buffer; filename: string; count: number }> {
        const role = await this.roleRepository.getRoleByUid(roleUid, tenantUid);
        const showAllLeads = role?.show_all_leads === 1;
        const mode = query.mode === "all" ? "all" : "filtered";
        const assignedTo = showAllLeads ? (mode === "all" ? undefined : query.assignedTo || undefined) : userUid;

        const leads = await this.repository.getForExport(tenantUid, {
            mode,
            ...(assignedTo ? { assignedTo } : {}),
            ...(query.search ? { search: query.search } : {}),
            ...(query.statusUid ? { statusUid: query.statusUid } : {}),
            ...(query.leadSourceName ? { leadSourceName: query.leadSourceName } : {}),
            ...(query.leadSourceUid ? { leadSourceUid: query.leadSourceUid } : {}),
            ...(query.location ? { location: query.location } : {}),
            ...(query.minCapacity !== undefined ? { minCapacity: query.minCapacity } : {}),
            ...(query.maxCapacity !== undefined ? { maxCapacity: query.maxCapacity } : {}),
            ...(query.startDate ? { startDate: query.startDate } : {}),
            ...(query.endDate ? { endDate: query.endDate } : {}),
            ...(query.sortBy ? { sortBy: query.sortBy } : {}),
        });

        const categoryLabel = (category?: number | null) => {
            switch (Number(category)) {
                case 2:
                    return "EWS";
                case 3:
                    return "OBC";
                case 4:
                    return "SC/ST";
                default:
                    return "General / Open";
            }
        };

        const formatDateOnly = (value?: Date | string | null) => {
            if (!value) return "";
            const d = new Date(value);
            if (isNaN(d.getTime())) return "";
            return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
        };

        const formatDateTime = (value?: Date | string | null) => {
            if (!value) return "";
            const d = new Date(value);
            if (isNaN(d.getTime())) return "";
            return d.toLocaleString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
            });
        };

        const rows = leads.map((lead) => ({
            "Lead Number": lead.leadNumber || "",
            "Customer Name": [lead.firstName, lead.lastName].filter(Boolean).join(" ") || "Unnamed lead",
            "Mobile Number": lead.mobileNumber || "",
            "Alternate Number": lead.alternateNumber || "",
            Email: lead.email || "",
            Locality: lead.locality || "",
            City: lead.city || "",
            State: lead.state || "",
            "PIN Code": lead.pinCode || "",
            Address: lead.address || "",
            "Consumer Number": lead.consumerAccountNumber || "",
            Category: categoryLabel(lead.category),
            "Lead Source": lead.sourceName || "",
            "Referred By": lead.referredBy || "",
            Status: lead.statusName || "",
            "System Size (kW)": Number(lead.systemSize || 0),
            "Monthly Bill (INR)": Number(lead.monthlyBillAmount || 0),
            "Assigned To": lead.assignedUserName || "Unassigned",
            "Follow-up Date": formatDateTime(lead.followUpDate),
            Remarks: lead.remarks || "",
            "Created At": formatDateOnly(lead.createdAt),
        }));

        const worksheet = XLSX.utils.json_to_sheet(rows);
        const keys = Object.keys(rows[0] ?? {
            "Lead Number": "",
            "Customer Name": "",
            "Mobile Number": "",
            Email: "",
            City: "",
            State: "",
            Status: "",
        });
        worksheet["!cols"] = keys.map((key) => {
            const maxLen = Math.max(
                key.length,
                ...rows.map((r) => String((r as Record<string, unknown>)[key] ?? "").length)
            );
            return { wch: Math.min(Math.max(maxLen + 2, 12), 42) };
        });

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Leads");
        const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
        const dateStamp = new Date().toISOString().slice(0, 10);
        const prefix = mode === "all" ? "leads-all" : "leads-filtered";
        return {
            buffer,
            filename: `${prefix}-${dateStamp}.xlsx`,
            count: leads.length,
        };
    }
}
