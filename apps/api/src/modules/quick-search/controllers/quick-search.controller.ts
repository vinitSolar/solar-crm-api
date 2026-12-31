import type { Request, Response } from "express";
import type { IAuthenticatedRequest } from "../../auth/interfaces/auth.interface.js";
import type { QuickSearchService } from "../services/quick-search.service.js";
import { asyncHandler } from "../../../utils/async-handler.js";

export class QuickSearchController {
    private readonly service: QuickSearchService;

    constructor(service: QuickSearchService) {
        this.service = service;
    }

    public search = asyncHandler(async (req: Request, res: Response) => {
        const authReq = req as IAuthenticatedRequest;
        const q = String(req.query.q ?? "").trim();
        const rawLimit = Number(req.query.limit ?? 5);
        const limitPerSection = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 15) : 5;

        const data = await this.service.search(
            authReq.tenantUid,
            authReq.user.uid,
            authReq.roleUid,
            q,
            limitPerSection,
        );

        res.status(200).json({
            success: true,
            message: "Quick search completed successfully",
            data,
        });
    });

    public customerOverview = asyncHandler(async (req: Request, res: Response) => {
        const authReq = req as IAuthenticatedRequest;
        const leadUid = req.query.leadUid ? String(req.query.leadUid).trim() : undefined;
        const projectUid = req.query.projectUid ? String(req.query.projectUid).trim() : undefined;
        const surveyUid = req.query.surveyUid ? String(req.query.surveyUid).trim() : undefined;

        const data = await this.service.getCustomerOverview(
            authReq.tenantUid,
            authReq.user.uid,
            authReq.roleUid,
            {
                ...(leadUid ? { leadUid } : {}),
                ...(projectUid ? { projectUid } : {}),
                ...(surveyUid ? { surveyUid } : {}),
            },
        );

        res.status(200).json({
            success: true,
            message: "Customer overview fetched successfully",
            data,
        });
    });
}
