import type { Pool } from "pg";
import crypto from "crypto";
import type { FranchiseRepository } from "../repositories/franchise.repository.js";
import type {
    ICreateFranchiseRequest,
    ICreateFranchiseResponse,
    IUpdateFranchiseRequest,
    IFranchiseSafe,
    IFranchiseDetail,
    IFranchisePaginationQuery,
    IPaginatedFranchiseResponse,
} from "../interfaces/franchise.interface.js";
import { toCreateFranchiseDTO, toFranchiseSafe, toOwnerDetailsSafe, toBusinessDetailsSafe, toFranchiseDocumentSafe } from "../dto/franchise.dto.js";
import { FRANCHISE_MESSAGES } from "../constants/franchise.constants.js";
import { CustomError } from "../../../middlewares/error.middleware.js";
import { logger } from "@packages/logger/index.js";
import { FranchiseOnboardingService } from "./franchise-onboarding.service.js";
import { notificationService } from "../../notification/services/notification.service.js";
import { NOTIFICATION_CHANNEL, NOTIFICATION_TEMPLATE } from "../../notification/constants/notification.constants.js";
import { env } from "@packages/config/env.js";
import { storageService as storageServiceInstance } from "@packages/storage/index.js";

import { FranchiseDocumentTypeRepository } from "../repositories/franchise-document-type.repository.js";
import { LeadStatusRepository } from "../../leads/repositories/lead-status.repository.js";
import { LeadSourceRepository } from "../../leads/repositories/lead-source.repository.js";
import { ProjectStatusRepository } from "../../projects/repositories/project-status.repository.js";

/**
 * Franchise Service.
 *
 * Contains business logic for franchise operations.
 * Orchestrates transactional flows across multiple tables.
 */
export class FranchiseService {
    private readonly franchiseRepository: FranchiseRepository;
    private readonly franchiseOnboardingService: FranchiseOnboardingService;
    private readonly storageService: typeof storageServiceInstance;
    private readonly pool: Pool;
    private readonly franchiseDocumentTypeRepository: FranchiseDocumentTypeRepository;

    constructor(
        franchiseRepository: FranchiseRepository,
        franchiseOnboardingService: FranchiseOnboardingService,
        storageService: typeof storageServiceInstance,
        pool: Pool
    ) {
        this.franchiseRepository = franchiseRepository;
        this.franchiseOnboardingService = franchiseOnboardingService;
        this.storageService = storageService;
        this.pool = pool;
        this.franchiseDocumentTypeRepository = new FranchiseDocumentTypeRepository();
    }

    async updateLogo(uid: string, logoUrl: string, updatedBy: string): Promise<string> {
        logger.info("FranchiseService.updateLogo", { uid, logoUrl });

        const existingTenant = await this.franchiseRepository.getFranchiseByUid(uid);
        if (!existingTenant) {
            throw new CustomError(FRANCHISE_MESSAGES.NOT_FOUND, 404);
        }

        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");
            await this.franchiseRepository.updateTenant(client, uid, { logo: logoUrl }, updatedBy);
            await client.query("COMMIT");
            return logoUrl;
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.updateLogo failed", { error });
            throw new CustomError("Failed to update franchise logo", 500);
        } finally {
            client.release();
        }
    }

    // ─── Availability Check ─────────────────────────────────────────

    async checkAvailability(params: {
        code?: string;
        franchiseCode?: string;
        franchiseEmail?: string;
        franchiseMobile?: string;
        ownerEmail?: string;
        gstNumber?: string;
        panNumber?: string;
        cinNumber?: string;
        excludeUid?: string;
    }): Promise<{ fieldErrors: Record<string, string> }> {
        const fieldErrors: Record<string, string> = {};
        const excludeUid = params.excludeUid?.trim() || undefined;
        const codeValue = (params.code ?? params.franchiseCode)?.trim();

        if (codeValue && !excludeUid) {
            const existingCode = await this.franchiseRepository.findTenantByCode(codeValue.toUpperCase());
            if (existingCode && existingCode.isDeleted === 0) {
                fieldErrors.franchiseCode = "A franchise with this code already exists.";
            }
        }

        if (params.franchiseEmail?.trim()) {
            const email = params.franchiseEmail.trim().toLowerCase();
            const existingEmailTenant = await this.franchiseRepository.findTenantByEmail(email);
            if (existingEmailTenant && existingEmailTenant.uid !== excludeUid) {
                fieldErrors.franchiseEmail = "A franchise with this email already exists.";
            } else if (!excludeUid && (await this.franchiseRepository.checkIfUserEmailExists(email))) {
                fieldErrors.franchiseEmail = "This email is already registered to a user in the system.";
            }
        }

        if (params.franchiseMobile?.trim()) {
            const mobile = params.franchiseMobile.replace(/\D/g, "").slice(-10);
            if (mobile.length === 10) {
                const existingMobileTenant = await this.franchiseRepository.findTenantByMobile(mobile);
                if (existingMobileTenant && existingMobileTenant.uid !== excludeUid) {
                    fieldErrors.franchiseMobile = "A franchise with this mobile number already exists.";
                }
            }
        }

        if (params.ownerEmail?.trim()) {
            const ownerEmail = params.ownerEmail.trim().toLowerCase();
            const existingOwnerTenant = await this.franchiseRepository.findTenantByEmail(ownerEmail);
            if (existingOwnerTenant && existingOwnerTenant.uid !== excludeUid) {
                fieldErrors.ownerEmail = "Owner email is already registered to a franchise.";
            } else if (!excludeUid && (await this.franchiseRepository.checkIfOwnerEmailExists(ownerEmail))) {
                fieldErrors.ownerEmail = "Owner email is already registered to a franchise.";
            } else if (!excludeUid && (await this.franchiseRepository.checkIfUserEmailExists(ownerEmail))) {
                fieldErrors.ownerEmail = "Owner email is already registered to a user in the system.";
            }
        }

        if (params.gstNumber?.trim()) {
            const gst = params.gstNumber.trim().toUpperCase();
            const existingGst = await this.franchiseRepository.findBusinessByGstNumber(gst);
            if (existingGst && existingGst.tenantUid !== excludeUid) {
                fieldErrors.businessGstNumber = "This GST number is already registered to another franchise.";
            }
        }

        if (params.panNumber?.trim()) {
            const pan = params.panNumber.trim().toUpperCase();
            const existingPan = await this.franchiseRepository.findBusinessByPanNumber(pan);
            if (existingPan && existingPan.tenantUid !== excludeUid) {
                fieldErrors.businessPanNumber = "This PAN number is already registered to another franchise.";
            }
        }

        if (params.cinNumber?.trim()) {
            const cin = params.cinNumber.trim().toUpperCase();
            const existingCin = await this.franchiseRepository.findBusinessByCinNumber(cin);
            if (existingCin && existingCin.tenantUid !== excludeUid) {
                fieldErrors.businessCinNumber = "This CIN / Consumer number is already registered to another franchise.";
            }
        }

        return { fieldErrors };
    }

    // ─── Create ─────────────────────────────────────────────────────

    async createFranchise(data: ICreateFranchiseRequest, createdBy: string): Promise<ICreateFranchiseResponse> {
        const existingTenant = await this.franchiseRepository.findTenantByCode(data.franchise.code);
        if (existingTenant && existingTenant.isDeleted === 0) {
            throw new CustomError(FRANCHISE_MESSAGES.CODE_ALREADY_EXISTS, 409);
        }

        if (data.franchise.email) {
            const existingEmailTenant = await this.franchiseRepository.findTenantByEmail(data.franchise.email);
            if (existingEmailTenant) {
                throw new CustomError(FRANCHISE_MESSAGES.EMAIL_ALREADY_EXISTS, 409);
            }

            const existingUserEmail = await this.franchiseRepository.checkIfUserEmailExists(data.franchise.email);
            if (existingUserEmail) {
                throw new CustomError("Franchise email is already registered to a user in the system.", 409);
            }
        }

        if (data.owner.email && data.owner.email !== data.franchise.email) {
            const existingOwnerTenant = await this.franchiseRepository.findTenantByEmail(data.owner.email);
            if (existingOwnerTenant) {
                throw new CustomError("Owner email is already registered to a franchise.", 409);
            }

            const existingOwnerDetailEmail = await this.franchiseRepository.checkIfOwnerEmailExists(data.owner.email);
            if (existingOwnerDetailEmail) {
                throw new CustomError("Owner email is already registered to a franchise.", 409);
            }

            const existingUserEmail = await this.franchiseRepository.checkIfUserEmailExists(data.owner.email);
            if (existingUserEmail) {
                throw new CustomError("Owner email is already registered to a user in the system.", 409);
            }
        }

        const businessFieldErrors = await this.validateUniqueBusinessIdentifiers(data.business);
        if (businessFieldErrors.length > 0) {
            throw new CustomError(businessFieldErrors[0]!.message, 409, businessFieldErrors);
        }

        const normalizedBusiness = data.business
            ? {
                  ...data.business,
                  gstNumber: data.business.gstNumber.trim().toUpperCase(),
                  panNumber: data.business.panNumber.trim().toUpperCase(),
                  ...(data.business.cinNumber !== undefined
                      ? { cinNumber: data.business.cinNumber.trim().toUpperCase() }
                      : {}),
              }
            : data.business;

        const client = await this.pool.connect();

        try {
            await client.query("BEGIN");

            if (existingTenant && existingTenant.isDeleted === 1) {
                await this.franchiseRepository.releaseDeletedTenantCode(client, existingTenant.uid, existingTenant.code);
            }

            if (data.serviceAreaCityUids && data.serviceAreaCityUids.length > 0) {
                const assignedCities = await this.franchiseRepository.checkCityAssignments(client, data.serviceAreaCityUids);
                if (assignedCities.length > 0) {
                    throw new CustomError("This city is already assigned to another franchise.", 409);
                }
            }

            const tenant = await this.franchiseRepository.createTenant(client, data.franchise, createdBy);
            logger.info("FranchiseService.createFranchise — tenant created", { tenantUid: tenant.uid });

            const ownerDetails = await this.franchiseRepository.createOwnerDetails(client, tenant.uid, data.owner, createdBy);
            logger.info("FranchiseService.createFranchise — owner details created", { tenantUid: tenant.uid });

            await this.franchiseRepository.createBusinessDetails(client, tenant.uid, normalizedBusiness, createdBy);
            logger.info("FranchiseService.createFranchise — business details created", { tenantUid: tenant.uid });

            if (data.serviceAreaCityUids && data.serviceAreaCityUids.length > 0) {
                await this.franchiseRepository.insertServiceAreas(client, tenant.uid, data.serviceAreaCityUids, createdBy);
                logger.info("FranchiseService.createFranchise — service areas created", { tenantUid: tenant.uid });
            }

            await client.query("COMMIT");
            logger.info("FranchiseService.createFranchise — transaction committed", { tenantUid: tenant.uid });

            // Post-creation onboarding: Setup default roles and admin user
            // We run this outside the main franchise creation transaction so a failure here
            // doesn't rollback the tenant creation, but rather can be retried or logged.
            const credentials = await this.franchiseOnboardingService.setupDefaultRolesAndAdmin(
                tenant.uid,
                ownerDetails,
                createdBy,
                data.franchise.email,
                data.franchise.password
            );

            // Push Notification to Creator / Head Office Admin alerting of new franchise
            if (createdBy) {
                notificationService.send({
                    channel: NOTIFICATION_CHANNEL.PUSH,
                    template: NOTIFICATION_TEMPLATE.FRANCHISE_CREATED,
                    recipient: createdBy,
                    module: "franchise",
                    referenceUid: tenant.uid,
                    tenantUid: tenant.uid,
                    createdBy,
                    variables: {
                        franchise_name: tenant.name || data.franchise.name,
                        franchise_code: tenant.code || data.franchise.code,
                        city: data.business?.city || "",
                        franchise_uid: tenant.uid,
                    }
                }).catch(err => {
                    logger.error("Failed to trigger franchise created push notification:", err);
                });
            }

            return toCreateFranchiseDTO(tenant, credentials);
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.createFranchise — transaction rolled back", { error });

            if (error instanceof CustomError) throw error;
            throw new CustomError(FRANCHISE_MESSAGES.CREATION_FAILED, 500);
        } finally {
            client.release();
        }
    }

    // ─── Read ───────────────────────────────────────────────────────

    async getFranchisesByPagination(query: IFranchisePaginationQuery): Promise<IPaginatedFranchiseResponse> {
        logger.info("FranchiseService.getFranchisesByPagination", { query });

        const page = query.page && query.page > 0 ? query.page : 1;
        const limit = query.limit && query.limit > 0 ? query.limit : 10;

        const result = await this.franchiseRepository.getPaginatedFranchises(page, limit, query.search, query.status);

        return {
            data: result.rows.map(toFranchiseSafe),
            meta: {
                total: result.total,
                page,
                limit,
                totalPages: Math.ceil(result.total / limit),
            },
        };
    }

    async getAllFranchises(status: "active" | "deleted" | "all" = "active"): Promise<IFranchiseSafe[]> {
        logger.info("FranchiseService.getAllFranchises", { status });
        const franchises = await this.franchiseRepository.getAllFranchises(status);
        return franchises.map(toFranchiseSafe);
    }

    async getAllTenants(status: "active" | "deleted" | "all" = "active"): Promise<IFranchiseSafe[]> {
        logger.info("FranchiseService.getAllTenants", { status });
        const tenants = await this.franchiseRepository.getAllTenants(status);
        return tenants.map(toFranchiseSafe);
    }

    async getFranchiseByUid(uid: string): Promise<IFranchiseDetail> {
        logger.info("FranchiseService.getFranchiseByUid", { uid });

        const tenant = await this.franchiseRepository.getFranchiseByUid(uid);
        if (!tenant) {
            throw new CustomError(FRANCHISE_MESSAGES.NOT_FOUND, 404);
        }

        const owner = await this.franchiseRepository.getOwnerDetailsByTenantUid(uid);
        const business = await this.franchiseRepository.getBusinessDetailsByTenantUid(uid);
        const rawDocs = await this.franchiseRepository.getDocumentsByTenantUid(uid);
        const serviceAreas = await this.franchiseRepository.getServiceAreasByTenantUid(uid);

        const documents = rawDocs.map(doc => {
            const safeDoc = toFranchiseDocumentSafe(doc);
            safeDoc.documentTypeName = doc.documentTypeName || "";
            return safeDoc;
        });

        return {
            franchise: toFranchiseSafe(tenant),
            owner: owner ? toOwnerDetailsSafe(owner) : null,
            business: business ? toBusinessDetailsSafe(business) : null,
            documents,
            serviceAreas,
        };
    }

    async getServiceAreas(uid: string) {
        logger.info("FranchiseService.getServiceAreas", { uid });
        const existingTenant = await this.franchiseRepository.getFranchiseByUid(uid);
        if (!existingTenant) {
            throw new CustomError(FRANCHISE_MESSAGES.NOT_FOUND, 404);
        }
        return this.franchiseRepository.getServiceAreasByTenantUid(uid);
    }

    // ─── Update ─────────────────────────────────────────────────────

    private async validateUniqueBusinessIdentifiers(
        business: { gstNumber?: string; panNumber?: string; cinNumber?: string } | undefined,
        excludeUid?: string,
    ): Promise<Array<{ field: string; message: string }>> {
        const errors: Array<{ field: string; message: string }> = [];
        if (!business) return errors;

        if (business.gstNumber?.trim()) {
            const existingGst = await this.franchiseRepository.findBusinessByGstNumber(business.gstNumber.trim());
            if (existingGst && existingGst.tenantUid !== excludeUid) {
                errors.push({
                    field: "businessGstNumber",
                    message: "This GST number is already registered to another franchise.",
                });
            }
        }

        if (business.panNumber?.trim()) {
            const existingPan = await this.franchiseRepository.findBusinessByPanNumber(business.panNumber.trim());
            if (existingPan && existingPan.tenantUid !== excludeUid) {
                errors.push({
                    field: "businessPanNumber",
                    message: "This PAN number is already registered to another franchise.",
                });
            }
        }

        if (business.cinNumber?.trim()) {
            const existingCin = await this.franchiseRepository.findBusinessByCinNumber(business.cinNumber.trim());
            if (existingCin && existingCin.tenantUid !== excludeUid) {
                errors.push({
                    field: "businessCinNumber",
                    message: "This CIN / Consumer number is already registered to another franchise.",
                });
            }
        }

        return errors;
    }

    async updateFranchise(uid: string, data: IUpdateFranchiseRequest, updatedBy: string): Promise<IFranchiseDetail> {
        logger.info("FranchiseService.updateFranchise", { uid });

        const existingTenant = await this.franchiseRepository.getFranchiseByUid(uid);
        if (!existingTenant) {
            throw new CustomError(FRANCHISE_MESSAGES.NOT_FOUND, 404);
        }

        if (data.business) {
            const businessFieldErrors = await this.validateUniqueBusinessIdentifiers(data.business, uid);
            if (businessFieldErrors.length > 0) {
                throw new CustomError(businessFieldErrors[0]!.message, 409, businessFieldErrors);
            }
        }

        const client = await this.pool.connect();

        try {
            await client.query("BEGIN");

            let updatedTenant = existingTenant;
            if (data.franchise) {
                const result = await this.franchiseRepository.updateTenant(client, uid, data.franchise, updatedBy);
                if (result) updatedTenant = result;

                if (data.franchise.email !== undefined || data.franchise.password !== undefined) {
                    const updates = [];
                    const params = [];
                    if (data.franchise.email !== undefined) {
                        updates.push(`email = $${params.length + 1}`);
                        params.push(data.franchise.email);
                    }
                    if (data.franchise.password !== undefined) {
                        updates.push(`password = $${params.length + 1}`);
                        let hashedPassword = null;
                        if (data.franchise.password) {
                            const bcrypt = await import("bcrypt");
                            hashedPassword = await bcrypt.hash(data.franchise.password, 10);
                        }
                        params.push(hashedPassword);
                    }
                    if (updates.length > 0) {
                        params.push(uid);
                        await client.query(`
                            UPDATE users 
                            SET ${updates.join(", ")}
                            WHERE tenant_uid = $${params.length} 
                            AND role_uid = (SELECT uid FROM roles WHERE tenant_uid = $${params.length} AND name = 'Franchise Owner(Admin)' LIMIT 1)
                        `, params);

                        // Dispatch Credentials Email if password was updated
                        if (data.franchise.password) {
                            const recipientEmail = data.franchise.email || existingTenant.email;
                            const franchiseName = data.franchise.name || existingTenant.name;
                            try {
                                await notificationService.send({
                                    tenantUid: uid,
                                    module: "Franchise",
                                    referenceUid: uid,
                                    channel: NOTIFICATION_CHANNEL.EMAIL,
                                    template: NOTIFICATION_TEMPLATE.FRANCHISE_CREDENTIALS,
                                    recipient: recipientEmail as string,
                                    variables: {
                                        franchiseName: franchiseName,
                                        email: recipientEmail as string,
                                        password: data.franchise.password,
                                        loginUrl: `${env.APP.URL || 'http://localhost:5000'}/login`,
                                        heroImageUrl: `${env.APP.URL || 'http://localhost:5000'}/public/assets/email/crm-mobile-hero.png`,
                                        logoUrl: `${env.APP.URL || 'http://localhost:5000'}/public/assets/email/sunselect-logo.svg`
                                    }
                                });
                            } catch (emailError) {
                                logger.error("Failed to dispatch credentials email on update", { error: emailError, tenantUid: uid });
                            }
                        }
                    }
                }
            }

            if (data.owner) {
                await this.franchiseRepository.updateOwnerDetails(client, uid, data.owner, updatedBy);
            }

            if (data.business) {
                const normalizedBusiness = {
                    ...data.business,
                    ...(data.business.gstNumber !== undefined ? { gstNumber: data.business.gstNumber.trim().toUpperCase() } : {}),
                    ...(data.business.panNumber !== undefined ? { panNumber: data.business.panNumber.trim().toUpperCase() } : {}),
                    ...(data.business.cinNumber !== undefined ? { cinNumber: data.business.cinNumber.trim().toUpperCase() } : {}),
                };
                await this.franchiseRepository.updateBusinessDetails(client, uid, normalizedBusiness, updatedBy);
            }

            // Service Areas Update
            if (data.serviceAreaCityUids) {
                const existingServiceAreas = await this.franchiseRepository.getServiceAreasByTenantUid(uid);
                const existingCityUids = existingServiceAreas.map(sa => sa.cityUid);

                const newCityUids = data.serviceAreaCityUids;
                const toAdd = newCityUids.filter(cityUid => !existingCityUids.includes(cityUid));
                const toRemove = existingCityUids.filter(cityUid => !newCityUids.includes(cityUid));

                if (toAdd.length > 0) {
                    const assignedCities = await this.franchiseRepository.checkCityAssignments(client, toAdd, uid);
                    if (assignedCities.length > 0) {
                        throw new CustomError("This city is already assigned to another franchise.", 409);
                    }
                    await this.franchiseRepository.insertServiceAreas(client, uid, toAdd, updatedBy);
                }

                if (toRemove.length > 0) {
                    await this.franchiseRepository.softDeleteSpecificServiceAreas(client, uid, toRemove, updatedBy);
                }
            }

            await client.query("COMMIT");
            logger.info("FranchiseService.updateFranchise — transaction committed", { tenantUid: uid });

            const owner = await this.franchiseRepository.getOwnerDetailsByTenantUid(uid);
            const business = await this.franchiseRepository.getBusinessDetailsByTenantUid(uid);
            const rawDocs = await this.franchiseRepository.getDocumentsByTenantUid(uid);
            const serviceAreas = await this.franchiseRepository.getServiceAreasByTenantUid(uid);

            const documents = rawDocs.map(doc => {
                const safeDoc = toFranchiseDocumentSafe(doc);
                safeDoc.documentTypeName = doc.documentTypeName || "";
                return safeDoc;
            });

            return {
                franchise: toFranchiseSafe(updatedTenant),
                owner: owner ? toOwnerDetailsSafe(owner) : null,
                business: business ? toBusinessDetailsSafe(business) : null,
                documents,
                serviceAreas,
            };
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.updateFranchise — transaction rolled back", { error });

            if (error instanceof CustomError) throw error;
            throw new CustomError(FRANCHISE_MESSAGES.UPDATE_FAILED, 500);
        } finally {
            client.release();
        }
    }

    // ─── Delete / Restore ───────────────────────────────────────────

    async deleteFranchise(uid: string, deletedBy: string): Promise<void> {
        logger.info("FranchiseService.deleteFranchise", { uid });

        const existingTenant = await this.franchiseRepository.getFranchiseByUid(uid);
        if (!existingTenant) {
            throw new CustomError(FRANCHISE_MESSAGES.NOT_FOUND, 404);
        }

        const client = await this.pool.connect();

        try {
            await client.query("BEGIN");

            const success = await this.franchiseRepository.softDeleteFranchise(client, uid, deletedBy);
            if (!success) {
                throw new CustomError(FRANCHISE_MESSAGES.DELETE_FAILED, 500);
            }

            await client.query("COMMIT");
            logger.info("FranchiseService.deleteFranchise — transaction committed", { tenantUid: uid });
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.deleteFranchise — transaction rolled back", { error });

            if (error instanceof CustomError) throw error;
            throw new CustomError(FRANCHISE_MESSAGES.DELETE_FAILED, 500);
        } finally {
            client.release();
        }
    }

    async restoreFranchise(uid: string, updatedBy: string): Promise<void> {
        logger.info("FranchiseService.restoreFranchise", { uid });

        // Check if the franchise's email is already taken by another active franchise/user
        const deletedTenant = await this.franchiseRepository.getFranchiseByUidIncludingDeleted(uid);
        if (!deletedTenant) {
            throw new CustomError(FRANCHISE_MESSAGES.NOT_FOUND, 404);
        }

        if (deletedTenant.email) {
            const existingEmailTenant = await this.franchiseRepository.findTenantByEmail(deletedTenant.email);
            if (existingEmailTenant) {
                throw new CustomError(FRANCHISE_MESSAGES.EMAIL_ALREADY_EXISTS, 409);
            }

            const existingUserEmail = await this.franchiseRepository.checkIfUserEmailExists(deletedTenant.email);
            if (existingUserEmail) {
                throw new CustomError("Email is already registered to a user in the system.", 409);
            }
        }

        const client = await this.pool.connect();

        try {
            await client.query("BEGIN");

            const success = await this.franchiseRepository.restoreFranchise(client, uid, updatedBy);
            if (!success) {
                throw new CustomError(FRANCHISE_MESSAGES.RESTORE_FAILED, 404);
            }

            await client.query("COMMIT");
            logger.info("FranchiseService.restoreFranchise — transaction committed", { tenantUid: uid });
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.restoreFranchise — transaction rolled back", { error });

            if (error instanceof CustomError) throw error;
            throw new CustomError(FRANCHISE_MESSAGES.RESTORE_FAILED, 500);
        } finally {
            client.release();
        }
    }

    // ─── Documents ──────────────────────────────────────────────────

    async getDocumentTypes(tenantUid: string) {
        logger.info("FranchiseService.getDocumentTypes", { tenantUid });
        const types = await this.franchiseDocumentTypeRepository.getActiveTypes();
        const docs = await this.franchiseRepository.getDocumentsByTenantUid(tenantUid);

        return types.map(type => {
            return {
                ...type,
                documents: docs
                    .filter(doc => doc.documentTypeUid === type.uid)
                    .map(toFranchiseDocumentSafe)
            };
        });
    }

    async getDocuments(tenantUid: string) {
        logger.info("FranchiseService.getDocuments", { tenantUid });
        const rawDocs = await this.franchiseRepository.getDocumentsByTenantUid(tenantUid);
        return rawDocs.map(doc => {
            const safeDoc = toFranchiseDocumentSafe(doc);
            safeDoc.documentTypeName = doc.documentTypeName || "";
            return safeDoc;
        });
    }

    async uploadDocument(
        tenantUid: string,
        documentTypeUid: string,
        file: Express.Multer.File,
        documentNumber: string | undefined,
        createdBy: string
    ) {
        logger.info("FranchiseService.uploadDocument", { tenantUid, documentTypeUid });

        const docType = await this.franchiseDocumentTypeRepository.getByUid(documentTypeUid);
        if (!docType) {
            throw new CustomError("Document type not found", 404);
        }

        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");

            // Upload to storage
            const folderPath = `franchises/${tenantUid}/documents`;
            const fileUrl = await this.storageService.uploadFile(file.buffer, file.originalname, file.mimetype, folderPath);

            const payload: {
                documentNumber?: string;
                originalFileName: string;
                storedFileName: string;
                filePath: string;
                mimeType: string;
                fileSize: number;
            } = {
                originalFileName: file.originalname,
                storedFileName: fileUrl,
                filePath: fileUrl,
                mimeType: file.mimetype,
                fileSize: file.size
            };
            if (documentNumber !== undefined) {
                payload.documentNumber = documentNumber;
            }

            // Create db record
            const doc = await this.franchiseRepository.createDocument(
                client,
                tenantUid,
                documentTypeUid,
                payload,
                createdBy
            );

            await client.query("COMMIT");
            return toFranchiseDocumentSafe(doc);
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.uploadDocument failed", { error });
            throw new CustomError("Failed to upload franchise document", 500);
        } finally {
            client.release();
        }
    }

    async deleteDocument(tenantUid: string, documentUid: string, deletedBy: string) {
        logger.info("FranchiseService.deleteDocument", { tenantUid, documentUid });

        const doc = await this.franchiseRepository.getDocumentByUid(tenantUid, documentUid);
        if (!doc) {
            throw new CustomError("Document not found", 404);
        }

        const client = await this.pool.connect();
        try {
            await client.query("BEGIN");

            // Note: In a real scenario, you might also delete the file from storage
            // await this.storageService.deleteFile(doc.filePath);

            await this.franchiseRepository.softDeleteDocuments(client, tenantUid, [documentUid], deletedBy);

            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            logger.error("FranchiseService.deleteDocument failed", { error });
            throw new CustomError("Failed to delete franchise document", 500);
        } finally {
            client.release();
        }
    }
    async getSettingsMetadata(tenantUid: string) {
        const leadStatusRepo = new LeadStatusRepository(this.pool);
        const leadSourceRepo = new LeadSourceRepository(this.pool);
        const projectStatusRepo = new ProjectStatusRepository(this.pool);

        const leadStatuses = await leadStatusRepo.getAll(tenantUid, "active");
        const leadSources = await leadSourceRepo.getAll(tenantUid, "active");
        const projectStatuses = await projectStatusRepo.getAll(tenantUid, "active");

        return {
            leadStatuses,
            leadSources,
            projectStatuses,
        };
    }

    async createSettingsMetadata(tenantUid: string, type: string, data: any, createdBy: string) {
        if (type === 'lead_status') {
            const repo = new LeadStatusRepository(this.pool);
            return await repo.create(tenantUid, data, createdBy);
        }
        if (type === 'lead_source') {
            const repo = new LeadSourceRepository(this.pool);
            return await repo.create(tenantUid, data, createdBy);
        }
        if (type === 'project_status') {
            const repo = new ProjectStatusRepository(this.pool);
            return await repo.create(tenantUid, data, createdBy);
        }
        throw new CustomError(`Unsupported metadata type: ${type}`, 400);
    }

    async updateSettingsMetadata(tenantUid: string, itemUid: string, type: string, data: any, updatedBy: string) {
        if (type === 'lead_status') {
            const repo = new LeadStatusRepository(this.pool);
            const result = await repo.update(tenantUid, itemUid, data, updatedBy);
            if (!result) throw new CustomError("Lead status not found", 404);
            return result;
        }
        if (type === 'lead_source') {
            const repo = new LeadSourceRepository(this.pool);
            const result = await repo.update(tenantUid, itemUid, data, updatedBy);
            if (!result) throw new CustomError("Lead source not found", 404);
            return result;
        }
        if (type === 'project_status') {
            const repo = new ProjectStatusRepository(this.pool);
            const result = await repo.update(tenantUid, itemUid, data, updatedBy);
            if (!result) throw new CustomError("Project status not found", 404);
            return result;
        }
        throw new CustomError(`Unsupported metadata type: ${type}`, 400);
    }

    async deleteSettingsMetadata(tenantUid: string, itemUid: string, type: string, deletedBy: string) {
        if (type === 'lead_status') {
            const repo = new LeadStatusRepository(this.pool);
            const success = await repo.softDelete(tenantUid, itemUid, deletedBy);
            if (!success) throw new CustomError("Lead status not found", 404);
            return success;
        }
        if (type === 'lead_source') {
            const repo = new LeadSourceRepository(this.pool);
            const success = await repo.softDelete(tenantUid, itemUid, deletedBy);
            if (!success) throw new CustomError("Lead source not found", 404);
            return success;
        }
        if (type === 'project_status') {
            const repo = new ProjectStatusRepository(this.pool);
            const success = await repo.softDelete(tenantUid, itemUid, deletedBy);
            if (!success) throw new CustomError("Project status not found", 404);
            return success;
        }
        throw new CustomError(`Unsupported metadata type: ${type}`, 400);
    }
}
