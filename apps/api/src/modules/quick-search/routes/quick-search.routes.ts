import { Router } from "express";
import pool from "@packages/connection.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { QuickSearchRepository } from "../repositories/quick-search.repository.js";
import { QuickSearchService } from "../services/quick-search.service.js";
import { QuickSearchController } from "../controllers/quick-search.controller.js";

const router = Router();

const repository = new QuickSearchRepository(pool);
const service = new QuickSearchService(repository);
const controller = new QuickSearchController(service);

router.get("/", authenticate, controller.search);
router.get("/customer-overview", authenticate, controller.customerOverview);

export default router;
