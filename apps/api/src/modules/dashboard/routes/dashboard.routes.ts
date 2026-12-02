import { Router } from "express";
import pool from "@packages/connection.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { DashboardRepository } from "../repositories/dashboard.repository.js";
import { DashboardController } from "../controllers/dashboard.controller.js";

export function createDashboardRouter(): Router {
  const router = Router();
  const repository = new DashboardRepository(pool);
  const controller = new DashboardController(repository);

  router.use(authenticate);
  router.get("/analytics", controller.getAnalytics);

  return router;
}
