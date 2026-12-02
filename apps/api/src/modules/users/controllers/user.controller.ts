import type { Request, Response, NextFunction } from "express";
import type { UserService } from "../services/user.service.js";
import type { IAuthenticatedRequest } from "../../auth/interfaces/auth.interface.js";
import type { ICreateUserRequest, IUpdateUserRequest, IPaginationQuery } from "../interfaces/user.interface.js";
import { USER_MESSAGES } from "../constants/user.constants.js";
import { logger } from "@packages/logger/index.js";

export class UserController {
    private readonly userService: UserService;

    constructor(userService: UserService) {
        this.userService = userService;
    }

    getUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            logger.info("UserController.getUsers", { tenantUid: authReq.tenantUid });

            const page = req.body.page ? parseInt(req.body.page as string, 10) : 1;
            const limit = req.body.limit ? parseInt(req.body.limit as string, 10) : 10;
            const search = req.body.search as string | undefined;
            const status = req.body.status as "active" | "deleted" | "all" | undefined;

            const query: IPaginationQuery = { page, limit };
            if (search) {
                query.search = search;
            }
            if (status) {
                query.status = status;
            }
            const canSiteSurveyRaw = req.body.canSiteSurvey ?? req.body.can_site_survey;
            if (canSiteSurveyRaw !== undefined) {
                query.canSiteSurvey = Number(canSiteSurveyRaw);
            }
            const canInstallationRaw = req.body.canInstallation ?? req.body.can_installation;
            if (canInstallationRaw !== undefined) {
                query.canInstallation = Number(canInstallationRaw);
            }
            const canSaleRaw = req.body.canSale ?? req.body.can_sale;
            if (canSaleRaw !== undefined) {
                query.canSale = Number(canSaleRaw);
            }
            const roleUid = (req.body.roleUid ?? req.body.role_uid) as string | undefined;
            if (roleUid) {
                query.roleUid = roleUid;
            }
            if (req.body.startDate) {
                query.startDate = String(req.body.startDate);
            }
            if (req.body.endDate) {
                query.endDate = String(req.body.endDate);
            }
            if (req.body.sortBy) {
                query.sortBy = String(req.body.sortBy);
            }
            if (req.body.sortOrder) {
                query.sortOrder = String(req.body.sortOrder).toUpperCase() === "ASC" ? "ASC" : "DESC";
            }

            const paginatedResponse = await this.userService.getUsersByTenant(authReq.tenantUid, query);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.FETCHED_SUCCESS,
                data: paginatedResponse.users,
                meta: paginatedResponse.meta,
            });
        } catch (error) {
            next(error);
        }
    };

    getAllUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const raw = { ...(req.query || {}), ...(req.body || {}) };
            const status = raw.status as "active" | "deleted" | "all" | undefined;
            const canSiteSurveyRaw = raw.canSiteSurvey ?? raw.can_site_survey;
            const canSiteSurvey = canSiteSurveyRaw !== undefined ? Number(canSiteSurveyRaw) : undefined;
            const canInstallationRaw = raw.canInstallation ?? raw.can_installation;
            const canInstallation = canInstallationRaw !== undefined ? Number(canInstallationRaw) : undefined;
            const canSaleRaw = raw.canSale ?? raw.can_sale;
            const canSale = canSaleRaw !== undefined ? Number(canSaleRaw) : undefined;
            logger.info("UserController.getAllUsers", { tenantUid: authReq.tenantUid, status });

            const users = await this.userService.getAllUsersByTenant(authReq.tenantUid, status, canSiteSurvey, canInstallation, canSale);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.FETCHED_ALL_SUCCESS,
                data: users,
            });
        } catch (error) {
            next(error);
        }
    };

    getUsersForDropdown = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const raw = { ...(req.query || {}), ...(req.body || {}) };
            const status = raw.status as "active" | "deleted" | "all" | undefined;
            const canSiteSurveyRaw = raw.canSiteSurvey ?? raw.can_site_survey;
            const canSiteSurvey = canSiteSurveyRaw !== undefined ? Number(canSiteSurveyRaw) : undefined;
            const canInstallationRaw = raw.canInstallation ?? raw.can_installation;
            const canInstallation = canInstallationRaw !== undefined ? Number(canInstallationRaw) : undefined;
            const canSaleRaw = raw.canSale ?? raw.can_sale;
            const canSale = canSaleRaw !== undefined ? Number(canSaleRaw) : undefined;
            logger.info("UserController.getUsersForDropdown", { tenantUid: authReq.tenantUid, status });

            const users = await this.userService.getUsersForDropdown(authReq.tenantUid, authReq.user.uid, status, canSiteSurvey, canInstallation, canSale);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.FETCHED_ALL_SUCCESS,
                data: users,
            });
        } catch (error) {
            next(error);
        }
    };

    getUserByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const uid = req.params.uid as string;
            logger.info("UserController.getUserByUid", { uid, tenantUid: authReq.tenantUid });

            const user = await this.userService.getUserByUid(uid, authReq.tenantUid);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.FETCHED_ONE_SUCCESS,
                data: { user },
            });
        } catch (error) {
            next(error);
        }
    };

    getActiveAssignments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const uid = req.params.uid as string;
            logger.info("UserController.getActiveAssignments", { uid, tenantUid: authReq.tenantUid });

            const assignments = await this.userService.getActiveAssignments(uid, authReq.tenantUid);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.ACTIVE_ASSIGNMENTS_FETCHED_SUCCESS,
                data: assignments,
            });
        } catch (error) {
            next(error);
        }
    };

    createUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const data = req.body as ICreateUserRequest;
            
            logger.info("UserController.createUser", { tenantUid: authReq.tenantUid });

            const user = await this.userService.createUser(authReq.tenantUid, data, authReq.user.uid);

            res.status(201).json({
                success: true,
                message: USER_MESSAGES.CREATED_SUCCESS,
                data: { user },
            });
        } catch (error) {
            next(error);
        }
    };

    updateUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const uid = req.params.uid as string;
            const data = req.body as IUpdateUserRequest;
            
            logger.info("UserController.updateUser", { uid, tenantUid: authReq.tenantUid });

            const user = await this.userService.updateUser(uid, authReq.tenantUid, data, authReq.user.uid);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.UPDATED_SUCCESS,
                data: { user },
            });
        } catch (error) {
            next(error);
        }
    };

    deleteUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const uid = req.params.uid as string;
            
            logger.info("UserController.deleteUser", { uid, tenantUid: authReq.tenantUid });

            await this.userService.deleteUser(uid, authReq.tenantUid, authReq.user.uid);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.DELETED_SUCCESS,
                data: null,
            });
        } catch (error) {
            next(error);
        }
    };

    restoreUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const authReq = req as IAuthenticatedRequest;
            const uid = req.params.uid as string;
            
            logger.info("UserController.restoreUser", { uid, tenantUid: authReq.tenantUid });

            await this.userService.restoreUser(uid, authReq.tenantUid, authReq.user.uid);

            res.status(200).json({
                success: true,
                message: USER_MESSAGES.RESTORED_SUCCESS,
                data: null,
            });
        } catch (error) {
            next(error);
        }
    };
}
