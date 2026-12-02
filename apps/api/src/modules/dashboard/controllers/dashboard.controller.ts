import type { Request, Response, NextFunction } from "express";
import type { DashboardRepository } from "../repositories/dashboard.repository.js";
import type { IAuthenticatedRequest } from "../../auth/interfaces/auth.interface.js";
import pool from "@packages/connection.js";

export class DashboardController {
  private readonly repository: DashboardRepository;

  constructor(repository: DashboardRepository) {
    this.repository = repository;
  }

  getAnalytics = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const authReq = req as IAuthenticatedRequest;

      const roleRes = await pool.query<{ name: string; is_owner: number }>(
        `SELECT r.name, COALESCE(u.is_owner, 0) AS is_owner
         FROM users u
         LEFT JOIN roles r ON u.role_uid::text = r.uid::text AND r.is_deleted = 0
         WHERE u.uid::text = $1 AND u.is_deleted = 0
         LIMIT 1`,
        [authReq.user.uid],
      );
      const roleName = String(roleRes.rows[0]?.name ?? "").trim().toLowerCase();
      const isOwner = Number(roleRes.rows[0]?.is_owner ?? (authReq.user as any)?.isOwner ?? 0) === 1;
      const isAllowedRole =
        isOwner ||
        roleName === "master" ||
        roleName.includes("admin") ||
        roleName.includes("owner") ||
        roleName.includes("director");

      if (!isAllowedRole) {
        res.status(403).json({
          success: false,
          message: "Dashboard analytics are restricted to Master and Admin users.",
        });
        return;
      }

      const selectedTenantUid = typeof req.query.tenantUid === "string" ? req.query.tenantUid.trim() : null;
      const data = await this.repository.getAnalytics(authReq.tenantUid, selectedTenantUid);

      res.status(200).json({
        success: true,
        message: "Dashboard analytics fetched successfully",
        data,
      });
    } catch (error) {
      next(error);
    }
  };
}
