import express, { type Application, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import swaggerUi from "swagger-ui-express";
import { env } from "@packages/config/index.js";
import { swaggerSpec } from "./config/swagger.js";
import apiRoutes from "./routes/index.js";

const app: Application = express();

/**
 * Security
 */
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

/**
 * Enable CORS
 */
const ALLOWED_ORIGINS = new Set([
    "http://localhost:5173",
    "https://ind-solar-crm.vercel.app",
]);

app.use(
    cors({
        origin: (origin, callback) => {
            // Allow requests with no Origin header (mobile APK, curl, server-to-server)
            if (!origin || ALLOWED_ORIGINS.has(origin)) {
                callback(null, true);
                return;
            }
            callback(new Error(`Origin ${origin} not allowed by CORS`));
        },
        credentials: true,
    })
);

/**
 * Compress Responses
 */
app.use(compression());

/**
 * Parse Request Body
 */
app.use(
    express.json({
        verify: (req: any, _res, buf) => {
            req.rawBody = buf;
        }
    })
);
app.use(express.urlencoded({ extended: true }));

/**
 * API Error Logger (logs all status >= 400 failures to terminal)
 */
import { apiErrorLogger } from "./middlewares/api-logger.middleware.js";
app.use(apiErrorLogger);

/**
 * Serve Static Files
 */
import path from "path";
import { fileURLToPath } from "url";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(
    "/public",
    express.static(path.join(__dirname, "../public"), {
        setHeaders: (res) => {
            res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.removeHeader("X-Frame-Options");
            res.setHeader("Content-Security-Policy", "frame-ancestors *");
        },
    })
);

/**
 * Swagger API Documentation
 * Available at /api-docs in development
 */
if (env.APP.NODE_ENV === "development") {
    app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
        customCss: ".swagger-ui .topbar { display: none }",
        customSiteTitle: `${env.APP.NAME} - API Docs`,
    }));
}

/**
 * Webhook Routes (unauthenticated)
 */
import { createWhatsAppRouter } from "./modules/whatsapp/index.js";
const { webhookRouter: whatsappWebhookRouter } = createWhatsAppRouter();
app.use("/webhooks/whatsapp", whatsappWebhookRouter);

/**
 * API Routes
 */
app.use("/api/v1", apiRoutes);

/**
 * Health Check
 */
app.get("/health", (_, res) => {
    res.status(200).json({
        success: true,
        message: `${env.APP.NAME} API is running`,
    });
});

/**
 * 404 Not Found Handler for unmatched routes
 */
app.use((req: Request, res: Response) => {
    res.status(404).json({
        success: false,
        message: `Route not found: ${req.method} ${req.originalUrl}`,
    });
});

/**
 * Global Error Handler
 */
import { globalErrorHandler } from "./middlewares/error.middleware.js";
app.use(globalErrorHandler);

export default app;
