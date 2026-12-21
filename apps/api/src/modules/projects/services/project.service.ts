import type { ProjectRepository } from "../repositories/project.repository.js";
import type { ProjectStatusRepository } from "../repositories/project-status.repository.js";
import type { QuotationRepository } from "../../quotations/repositories/quotation.repository.js";
import type { StateSubsidyRuleRepository } from "../../state-subsidy-rules/repositories/state-subsidy-rule.repository.js";
import type { SubsidyRequiredDocumentRepository, ICombinedRequiredDocumentDetail } from "../../state-subsidy-rules/repositories/subsidy-required-document.repository.js";
import type { ProjectInstallationMilestoneRepository } from "../repositories/project-installation-milestone.repository.js";
import type { LeadRepository } from "../../leads/repositories/lead.repository.js";
import type { SubsidyTrackerRepository } from "../../subsidy-trackers/repositories/subsidy-tracker.repository.js";
import type { AuditLogService } from "../../audit-logs/services/audit-logs.service.js";
import type { ProjectInstallationMilestoneDocumentRepository } from "../repositories/project-milestone-document.repository.js";
import { storageService } from "@packages/storage/index.js";
import path from "path";
import type { NoteService } from "../../notes/services/note.service.js";
import type { ICreateProject, IUpdateProject, IProjectSafe, IPaginationQuery, IPaginatedResponse } from "../interfaces/project.interface.js";
import { toProjectSafe } from "../dto/project.dto.js";
import { CustomError } from "../../../middlewares/error.middleware.js";
import { PROJECT_MESSAGES, PROJECT_STATUS_MESSAGES } from "../constants/project.constants.js";
import { AUDIT_LOG_ACTIONS } from "../../audit-logs/constants/audit-logs.constants.js";
import { logger } from "@packages/logger/index.js";
import { notificationService } from "../../notification/services/notification.service.js";
import { NOTIFICATION_CHANNEL, NOTIFICATION_TEMPLATE } from "../../notification/constants/notification.constants.js";
import { statusEventBus, STATUS_EVENTS, workflowAutomationService } from "../../automation/index.js";

export class ProjectService {
    private readonly repository: ProjectRepository;
    private readonly statusRepository: ProjectStatusRepository;
    private readonly subsidyRuleRepository: StateSubsidyRuleRepository;
    private readonly requiredDocRepository: SubsidyRequiredDocumentRepository;
    private readonly milestoneRepository: ProjectInstallationMilestoneRepository;
    private readonly quotationRepository: QuotationRepository;
    private readonly leadRepository: LeadRepository;
    private readonly subsidyTrackerRepository: SubsidyTrackerRepository;
    private readonly auditLogService: AuditLogService;
    private readonly milestoneDocumentRepository: ProjectInstallationMilestoneDocumentRepository;
    private readonly noteService: NoteService;

    constructor(
        repository: ProjectRepository,
        statusRepository: ProjectStatusRepository,
        milestoneRepository: ProjectInstallationMilestoneRepository,
        quotationRepository: QuotationRepository,
        subsidyRuleRepository: StateSubsidyRuleRepository,
        requiredDocRepository: SubsidyRequiredDocumentRepository,
        leadRepository: LeadRepository,
        subsidyTrackerRepository: SubsidyTrackerRepository,
        auditLogService: AuditLogService,
        milestoneDocumentRepository: ProjectInstallationMilestoneDocumentRepository,
        noteService: NoteService
    ) {
        this.repository = repository;
        this.statusRepository = statusRepository;
        this.milestoneRepository = milestoneRepository;
        this.quotationRepository = quotationRepository;
        this.subsidyRuleRepository = subsidyRuleRepository;
        this.requiredDocRepository = requiredDocRepository;
        this.leadRepository = leadRepository;
        this.subsidyTrackerRepository = subsidyTrackerRepository;
        this.auditLogService = auditLogService;
        this.milestoneDocumentRepository = milestoneDocumentRepository;
        this.noteService = noteService;
    }

    async createProject(tenantUid: string, data: ICreateProject, createdBy: string, ipAddress?: string, userAgent?: string): Promise<IProjectSafe> {
        logger.info("ProjectService.createProject", { tenantUid, quotationUid: data.quotationUid });

        // 1. Validate quotation
        const quotation = await this.quotationRepository.findByUid(tenantUid, data.quotationUid);
        if (!quotation) {
            throw new CustomError(PROJECT_MESSAGES.QUOTATION_NOT_FOUND, 404);
        }

        // status 2 = Approved, status 4 = Converted
        if (quotation.status !== 2 && quotation.status !== 4) {
            throw new CustomError(PROJECT_MESSAGES.QUOTATION_NOT_APPROVED, 400);
        }

        // 2. Check if an active project already exists for this quotation
        const existingProject = await this.repository.getActiveProjectByQuotationUid(tenantUid, data.quotationUid);
        if (existingProject) {
            throw new CustomError(PROJECT_MESSAGES.ALREADY_EXISTS, 400);
        }

        // 2.5 Check existing projects for this lead:
        // - If an existing project has a closed status (isClosed: 1), block creating another project.
        // - If an existing project is still open (isClosed !== 1), move it to "Cancelled" status.
        const existingLeadProjects = await this.repository.getProjectsByLeadUid(tenantUid, quotation.leadUid);
        const latestLeadProject = existingLeadProjects[0];
        const hasNonCancelledClosed = existingLeadProjects.some(
            (p) => p.isClosed === 1 && (p.statusName || "").trim().toLowerCase() !== "cancelled"
        );
        if (hasNonCancelledClosed || (latestLeadProject && latestLeadProject.isClosed === 1)) {
            throw new CustomError("Cannot create a new project because an existing project for this lead is already closed.", 400);
        }

        const openLeadProjects = existingLeadProjects.filter((p) => p.isClosed !== 1);
        const cancelledStatus = openLeadProjects.length > 0
            ? await this.statusRepository.getByName(tenantUid, "Cancelled")
            : null;

        // 3. Get default project status
        let defaultStatus = await this.statusRepository.getDefault(tenantUid);
        if (!defaultStatus) {
            const activeStatuses = await this.statusRepository.getAll(tenantUid, "active");
            if (activeStatuses.length > 0 && activeStatuses[0]) {
                defaultStatus = activeStatuses[0];
            }
        }
        if (!defaultStatus) {
            throw new CustomError("No default project status found. Please create one.", 400);
        }

        // 4. Generate Project Number
        const projectNumber = await this.repository.generateProjectNumber(tenantUid);

        // 5. Fetch Lead to generate Project Name
        const lead = await this.leadRepository.getByUid(tenantUid, quotation.leadUid);
        if (!lead) {
            throw new CustomError("Lead associated with this quotation was not found.", 404);
        }

        const firstName = lead.firstName ? lead.firstName.trim() : "Customer";
        const lastName = lead.lastName ? ` ${lead.lastName.trim()}` : "";
        const fullName = `${firstName}${lastName}`;
        const quotationSystemSize = Number(quotation.systemSize);
        const leadSystemSize = Number(lead.systemSize);
        const systemSize =
            Number.isFinite(quotationSystemSize) && quotationSystemSize > 0
                ? quotationSystemSize
                : Number.isFinite(leadSystemSize) && leadSystemSize > 0
                  ? leadSystemSize
                  : lead.systemSize || "0";
        const projectName = `${fullName} - ${systemSize}kW - ${projectNumber}`;

        // 6. Insert Project with guaranteed assigned manager (fallback to lead's assignedTo or creator)
        const assignedManagerUid = data.projectManagerUid || lead.assignedTo || createdBy;
        const createData = {
            ...data,
            projectManagerUid: assignedManagerUid,
            projectName,
            leadUid: quotation.leadUid,
            statusUid: defaultStatus.uid,
            projectNumber
        };

        try {
            const project = await this.repository.runInTransaction(async (client) => {
                if (openLeadProjects.length > 0 && cancelledStatus) {
                    for (const openProj of openLeadProjects) {
                        await this.repository.update(
                            tenantUid,
                            openProj.uid,
                            { projectStatusUid: cancelledStatus.uid },
                            createdBy,
                            client
                        );
                    }
                }

                const created = await this.repository.create(tenantUid, createData, createdBy, client);

                // Generate Milestones from Templates
                await this.milestoneRepository.bulkInsertFromTemplates(tenantUid, created.uid, createdBy, client);

                // Auto-create Subsidy Tracker
                await this.subsidyTrackerRepository.create(tenantUid, {
                    projectUid: created.uid,
                    leadUid: created.leadUid,
                    name: created.projectName,
                }, createdBy, client);

                return created;
            });

            if (data.remarks) {
                await this.noteService.handleIncomingNote(tenantUid, 'project', project.uid, data.remarks, createdBy).catch((noteErr) => {
                    logger.error("Failed to save initial project note:", noteErr);
                });
                project.remarks = data.remarks;
            }

            // Audit Log
            await this.auditLogService.log({
                tenantUid,
                module: "Project",
                recordUid: project.uid,
                action: AUDIT_LOG_ACTIONS.CREATE,
                message: `Project ${project.projectNumber} created from Quotation ${quotation.quotationNumber}.`,
                ipAddress,
                userAgent,
                createdBy
            }).catch((auditErr) => {
                logger.error("Failed to write project creation audit log:", auditErr);
            });

            // Push Notification to assigned Sales Executive
            if (lead.assignedTo) {
                this.sendProjectCreatedPushNotification(tenantUid, project, lead.assignedTo, createdBy).catch(err => {
                    logger.error("Failed to trigger project created push notification:", err);
                });
            }

            // Push Notification to assigned Project Manager
            if (project.projectManagerUid) {
                this.sendProjectManagerAssignedPushNotification(tenantUid, project, project.projectManagerUid, createdBy).catch(err => {
                    logger.error("Failed to trigger project manager assigned push notification:", err);
                });
            }

            return toProjectSafe(project);
        } catch (error) {
            logger.error("ProjectService.createProject error", {
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
            if (error instanceof CustomError) {
                throw error;
            }
            throw new CustomError(PROJECT_MESSAGES.CREATION_FAILED, 500);
        }
    }

    async getProjectByUid(tenantUid: string, uid: string): Promise<IProjectSafe> {
        const project = await this.repository.getByUid(tenantUid, uid);
        if (!project) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }
        return toProjectSafe(project);
    }

    async getProjectRequiredSubsidyDocuments(
        tenantUid: string,
        uid: string,
        subsidyUids?: string[]
    ): Promise<(ICombinedRequiredDocumentDetail & { isUploaded: boolean; fileUrl: string | null; uploadedByUid: string | null; uploadedByName: string | null; uploadedAt: Date | null })[]> {
        const projectInfo = await this.repository.getProjectLeadState(tenantUid, uid);
        if (!projectInfo) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }

        let targetSubsidyUids = subsidyUids || [];

        // Auto-resolve subsidy rules matching project's customer state if not explicitly specified
        if (targetSubsidyUids.length === 0 && projectInfo.state) {
            const rules = await this.subsidyRuleRepository.findByStateUidOrAll(projectInfo.state);
            targetSubsidyUids = rules.map((r) => r.uid);
        }

        if (targetSubsidyUids.length === 0) {
            return [];
        }

        const requiredDocs = await this.requiredDocRepository.getCombinedRequiredDocuments(targetSubsidyUids);

        return requiredDocs.map(doc => {
            return {
                ...doc,
                isUploaded: false,
                fileUrl: null,
                uploadedByUid: null,
                uploadedByName: null,
                uploadedAt: null,
                uploadedDocuments: []
            };
        });
    }

    async getProjectsPaginated(tenantUid: string, query: IPaginationQuery): Promise<IPaginatedResponse<IProjectSafe>> {
        const page = query.page && query.page > 0 ? query.page : 1;
        const limit = query.limit && query.limit > 0 ? query.limit : 10;
        
        const filters: { projectStatusUid?: string; projectManagerUid?: string; startDate?: string; endDate?: string } = {};
        if (query.projectStatusUid !== undefined) filters.projectStatusUid = query.projectStatusUid;
        if (query.projectManagerUid !== undefined) filters.projectManagerUid = query.projectManagerUid;
        if (query.startDate !== undefined) filters.startDate = query.startDate;
        if (query.endDate !== undefined) filters.endDate = query.endDate;

        const result = await this.repository.getPaginated(tenantUid, page, limit, query.search, query.status, filters);

        return {
            data: result.rows.map(toProjectSafe),
            meta: {
                total: result.total,
                page,
                limit,
                totalPages: Math.ceil(result.total / limit),
                allCount: result.allCount,
                statusCounts: result.statusCounts,
            },
        };
    }

    async updateProject(tenantUid: string, uid: string, data: IUpdateProject, updatedBy: string, ipAddress?: string, userAgent?: string): Promise<IProjectSafe> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }

        let newStatusName: string | undefined;
        if (data.projectStatusUid) {
            const status = await this.statusRepository.getByUid(tenantUid, data.projectStatusUid);
            if (!status) throw new CustomError(PROJECT_STATUS_MESSAGES.NOT_FOUND, 400);
            newStatusName = status.name;
        }

        try {
            if (data.remarks !== undefined) {
                await this.noteService.handleIncomingNote(tenantUid, 'project', uid, data.remarks, updatedBy);
            }
            const updated = await this.repository.update(tenantUid, uid, data, updatedBy);
            if (!updated) {
                throw new CustomError(PROJECT_MESSAGES.UPDATE_FAILED, 500);
            }
            if (data.remarks !== undefined) {
                updated.remarks = data.remarks || null;
            }

            await this.auditLogService.logUpdate({
                tenantUid,
                module: "Project",
                recordUid: uid,
                oldRecord: existing,
                newRecord: updated,
                ipAddress,
                userAgent,
                createdBy: updatedBy
            });

            // Push Notification if PM changed
            if (data.projectManagerUid && data.projectManagerUid !== existing.projectManagerUid) {
                this.sendProjectManagerAssignedPushNotification(tenantUid, updated, data.projectManagerUid, updatedBy).catch(err => {
                    logger.error("Failed to trigger project manager assigned push notification:", err);
                });
            }

            // Push Notification if status changed
            if (data.projectStatusUid && data.projectStatusUid !== existing.projectStatusUid && newStatusName) {
                this.sendProjectStatusChangedPushNotification(tenantUid, updated, newStatusName, updatedBy).catch(err => {
                    logger.error("Failed to trigger project status change push notification:", err);
                });
            }

            return toProjectSafe(updated);
        } catch (error) {
            logger.error("ProjectService.updateProject error", {
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
            if (error instanceof CustomError) {
                throw error;
            }
            throw new CustomError(PROJECT_MESSAGES.UPDATE_FAILED, 500);
        }
    }

    async assignProjectManager(tenantUid: string, uid: string, projectManagerUid: string, updatedBy: string, ipAddress?: string, userAgent?: string): Promise<IProjectSafe> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }

        try {
            const updated = await this.repository.update(tenantUid, uid, { projectManagerUid }, updatedBy);
            if (!updated) {
                throw new CustomError(PROJECT_MESSAGES.UPDATE_FAILED, 500);
            }

            await this.auditLogService.log({
                tenantUid,
                module: "Project",
                recordUid: uid,
                action: AUDIT_LOG_ACTIONS.UPDATE,
                message: `Assigned project manager to Project ${existing.projectNumber}.`,
                ipAddress,
                userAgent,
                createdBy: updatedBy
            });

            // Push Notification to assigned PM
            this.sendProjectManagerAssignedPushNotification(tenantUid, updated, projectManagerUid, updatedBy).catch(err => {
                logger.error("Failed to trigger project manager assigned push notification:", err);
            });

            return toProjectSafe(updated);
        } catch (error) {
            logger.error("ProjectService.assignProjectManager error", {
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
            if (error instanceof CustomError) {
                throw error;
            }
            throw new CustomError(PROJECT_MESSAGES.UPDATE_FAILED, 500);
        }
    }

    async changeProjectStatus(tenantUid: string, uid: string, statusUid: string, updatedBy: string, ipAddress?: string, userAgent?: string): Promise<IProjectSafe> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }

        const newStatus = await this.statusRepository.getByUid(tenantUid, statusUid);
        if (!newStatus) throw new CustomError(PROJECT_STATUS_MESSAGES.NOT_FOUND, 400);

        try {
            const updated = await this.repository.update(tenantUid, uid, { projectStatusUid: statusUid }, updatedBy);
            if (!updated) {
                throw new CustomError(PROJECT_MESSAGES.UPDATE_FAILED, 500);
            }

            await this.auditLogService.log({
                tenantUid,
                module: "Project",
                recordUid: uid,
                action: AUDIT_LOG_ACTIONS.UPDATE,
                message: `Project status changed from '${existing.statusName}' to '${newStatus.name}'.`,
                ipAddress,
                userAgent,
                createdBy: updatedBy
            });

            // Push Notification for status change
            this.sendProjectStatusChangedPushNotification(tenantUid, updated, newStatus.name, updatedBy).catch(err => {
                logger.error("Failed to trigger project status change push notification:", err);
            });

            return toProjectSafe(updated);
        } catch (error) {
            logger.error("ProjectService.changeProjectStatus error", {
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
            if (error instanceof CustomError) {
                throw error;
            }
            throw new CustomError(PROJECT_MESSAGES.UPDATE_FAILED, 500);
        }
    }

    async deleteProject(tenantUid: string, uid: string, deletedBy: string, ipAddress?: string, userAgent?: string): Promise<void> {
        const existing = await this.repository.getByUid(tenantUid, uid);
        if (!existing) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }

        const success = await this.repository.softDelete(tenantUid, uid, deletedBy);
        if (!success) {
            throw new CustomError(PROJECT_MESSAGES.DELETE_FAILED, 500);
        }

        await this.auditLogService.log({
            tenantUid,
            module: "Project",
            recordUid: uid,
            action: AUDIT_LOG_ACTIONS.DELETE,
            message: `Project ${existing.projectNumber} was deleted.`,
            ipAddress,
            userAgent,
            createdBy: deletedBy
        });
    }

    async restoreProject(tenantUid: string, uid: string, updatedBy: string, ipAddress?: string, userAgent?: string): Promise<void> {
        const success = await this.repository.restore(tenantUid, uid, updatedBy);
        if (!success) {
            throw new CustomError(PROJECT_MESSAGES.RESTORE_FAILED, 404);
        }

        await this.auditLogService.log({
            tenantUid,
            module: "Project",
            recordUid: uid,
            action: AUDIT_LOG_ACTIONS.UPDATE, // or restore
            message: `Project was restored.`,
            ipAddress,
            userAgent,
            createdBy: updatedBy
        });
    }

    async permanentDeleteProject(tenantUid: string, uid: string): Promise<void> {
        const deleted = await this.repository.hardDelete(tenantUid, uid);
        if (!deleted) {
            throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);
        }
    }

    // --- INSTALLATION MILESTONES ---

    async getProjectMilestones(tenantUid: string, projectUid: string) {
        const project = await this.repository.getByUidWithDeleted(tenantUid, projectUid);
        if (!project) throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);

        // Sync any new installation milestone templates created after project was generated
        await this.milestoneRepository.syncMissingTemplates(tenantUid, projectUid, "system");

        const milestones = await this.milestoneRepository.getByProjectUid(tenantUid, projectUid);
        
        // Fetch documents for each milestone
        const milestonesWithDocs = await Promise.all(milestones.map(async (m) => {
            const documents = await this.milestoneDocumentRepository.getDocumentsByMilestoneUid(tenantUid, m.uid);
            return {
                ...m,
                documents: (documents || []).map(doc => ({
                    ...doc,
                    imageUrl: storageService.getPublicUrl(doc.imagePath) || doc.imagePath,
                }))
            };
        }));
        
        return milestonesWithDocs;
    }



    async updateMilestoneStatus(tenantUid: string, projectUid: string, milestoneUid: string, status: number, remarks: string | null, updatedBy: string) {
        const project = await this.repository.getByUid(tenantUid, projectUid);
        if (!project) throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);

        const milestone = await this.milestoneRepository.getByUid(tenantUid, milestoneUid);
        if (!milestone || milestone.projectUid !== projectUid) {
            throw new CustomError("Milestone not found for this project", 404);
        }

        // If completing, we'll bypass the backend document check since documents are now handled by master-documents.

        // Update the milestone status
        await this.milestoneRepository.updateMilestoneStatus(tenantUid, milestoneUid, status, updatedBy);
        
        if (remarks) {
            await this.noteService.handleIncomingNote(tenantUid, 'project_installation_milestone', milestoneUid, remarks, updatedBy);
        }

        let hasNext = false;
        // Start next milestone if marked as complete
        if (status === 2) {
            hasNext = await this.milestoneRepository.startNextMilestone(tenantUid, projectUid, milestone.sequenceNo, updatedBy);
        }

        // Direct execution of automated status progression (advance to In Progress, or all complete -> Commissioned)
        try {
            await workflowAutomationService.onMilestoneCompleted(tenantUid, projectUid, milestoneUid, updatedBy);
        } catch (autoErr) {
            logger.error("[ProjectService] onMilestoneCompleted automation error", { autoErr });
        }

        // Also emit Milestone Updated event for other asynchronous listeners
        statusEventBus.emitEvent(STATUS_EVENTS.MILESTONE_UPDATED, {
            tenantUid,
            actorUid: updatedBy,
            entityType: "project",
            entityUid: projectUid,
            metadata: { milestoneUid, sequenceNo: milestone.sequenceNo, status, hasNext }
        });

        const refreshedProject = await this.repository.getByUid(tenantUid, projectUid);

        await this.auditLogService.log({
            tenantUid,
            module: "Project",
            recordUid: projectUid,
            action: AUDIT_LOG_ACTIONS.UPDATE,
            message: `Milestone '${milestone.title}' status updated to ${status}`,
            createdBy: updatedBy
        });

        return { updated: true, nextStarted: hasNext, project: refreshedProject ? toProjectSafe(refreshedProject) : null };
    }

    async uploadMilestoneDocument(tenantUid: string, projectUid: string, milestoneUid: string, file: Express.Multer.File, createdBy: string) {
        // Validate project
        const project = await this.repository.getByUid(tenantUid, projectUid);
        if (!project) throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);

        // Validate milestone
        const milestone = await this.milestoneRepository.getByUid(tenantUid, milestoneUid);
        if (!milestone || milestone.projectUid !== projectUid) {
            throw new CustomError("Milestone not found for this project", 404);
        }

        // Upload to storage
        const folder = `projects/${tenantUid}/${projectUid}/milestones/${milestoneUid}`;
        const fileUrlResult = await storageService.uploadFileWithPath(
            file.buffer,
            file.originalname,
            file.mimetype,
            folder
        );

        const fileName = fileUrlResult.path || path.basename(fileUrlResult.url);

        // Save metadata
        const document = await this.milestoneDocumentRepository.addDocument(
            tenantUid,
            milestoneUid,
            {
                imageName: file.originalname,
                imagePath: fileName,
                mimeType: file.mimetype,
                fileSize: file.size,
            },
            createdBy
        );

        return {
            ...document,
            imageUrl: storageService.getPublicUrl(document.imagePath) || document.imagePath,
        };
    }

    async deleteMilestoneDocument(tenantUid: string, projectUid: string, milestoneUid: string, documentUid: string, deletedBy: string) {
        // Validate project
        const project = await this.repository.getByUid(tenantUid, projectUid);
        if (!project) throw new CustomError(PROJECT_MESSAGES.NOT_FOUND, 404);

        // Validate milestone
        const milestone = await this.milestoneRepository.getByUid(tenantUid, milestoneUid);
        if (!milestone || milestone.projectUid !== projectUid) {
            throw new CustomError("Milestone not found for this project", 404);
        }

        const document = await this.milestoneDocumentRepository.getByUid(tenantUid, documentUid);
        if (!document || document.projectMilestoneUid !== milestoneUid) {
            throw new CustomError("Document not found", 404);
        }

        const deleted = await this.milestoneDocumentRepository.softDeleteDocument(tenantUid, documentUid, deletedBy);
        if (!deleted) {
            throw new CustomError("Failed to delete document", 500);
        }

        await this.auditLogService.log({
            tenantUid,
            module: "Project",
            recordUid: projectUid,
            action: AUDIT_LOG_ACTIONS.DELETE,
            message: `Deleted milestone document: ${document.imageName} for milestone '${milestone.title}'`,
            createdBy: deletedBy
        });

        return true;
    }

    /**
     * Helper to dispatch real-time FCM Push Notification when a project is created
     */
    private async sendProjectCreatedPushNotification(
        tenantUid: string,
        project: any,
        recipientUserUid: string,
        createdBy?: string
    ): Promise<void> {
        try {
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.PROJECT_CREATED,
                recipient: recipientUserUid,
                module: "project",
                referenceUid: project.uid,
                tenantUid,
                createdBy: createdBy || "SYSTEM",
                variables: {
                    project_number: project.projectNumber || "Project",
                    project_name: project.projectName || "Solar Project",
                    project_uid: project.uid,
                }
            });
        } catch (err) {
            logger.error("Error dispatching project created push notification:", err);
        }
    }

    /**
     * Helper to dispatch real-time FCM Push Notification when a PM is assigned to a project
     */
    private async sendProjectManagerAssignedPushNotification(
        tenantUid: string,
        project: any,
        projectManagerUid: string,
        createdBy?: string
    ): Promise<void> {
        try {
            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.PROJECT_MANAGER_ASSIGNED,
                recipient: projectManagerUid,
                module: "project",
                referenceUid: project.uid,
                tenantUid,
                createdBy: createdBy || "SYSTEM",
                variables: {
                    project_number: project.projectNumber || "Project",
                    project_name: project.projectName || "Solar Installation",
                    project_uid: project.uid,
                }
            });
        } catch (err) {
            logger.error("Error dispatching project manager assigned push notification:", err);
        }
    }

    /**
     * Helper to dispatch real-time FCM Push Notification when project status changes
     */
    private async sendProjectStatusChangedPushNotification(
        tenantUid: string,
        project: any,
        statusName: string,
        createdBy?: string
    ): Promise<void> {
        try {
            const recipientUid = project.projectManagerUid;
            if (!recipientUid) return;

            await notificationService.send({
                channel: NOTIFICATION_CHANNEL.PUSH,
                template: NOTIFICATION_TEMPLATE.PROJECT_STATUS_CHANGED,
                recipient: recipientUid,
                module: "project",
                referenceUid: project.uid,
                tenantUid,
                createdBy: createdBy || "SYSTEM",
                variables: {
                    project_number: project.projectNumber || "Project",
                    project_name: project.projectName || "Solar Project",
                    status_name: statusName,
                    project_uid: project.uid,
                }
            });
        } catch (err) {
            logger.error("Error dispatching project status changed push notification:", err);
        }
    }
}
