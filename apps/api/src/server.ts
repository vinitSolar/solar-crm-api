import dns from "node:dns";
if (typeof dns.setDefaultResultOrder === "function") {
    dns.setDefaultResultOrder("ipv4first");
}

import { env } from "@packages/config/index.js";
import { connectDatabase } from "@packages/index.js";
import { connectRedis } from "@packages/redis/index.js";
import { startNotificationWorker, emailProvider } from "./modules/notification/index.js";
import { startQuotationWorker } from "./modules/quotations/index.js";
import { startFollowUpReminderScheduler } from "./modules/leads/index.js";
import { workflowAutomationService } from "./modules/automation/index.js";
import http from "http";

import app from "./app.js";

const server = http.createServer(app);
server.requestTimeout = 30000;
server.headersTimeout = 35000;
server.keepAliveTimeout = 65000;

async function startServer() {
    // Connect to database and run migrations
    await connectDatabase();

    // Connect to Redis if available
    await connectRedis();

    // Verify email provider configuration / connectivity
    emailProvider.verifyConnection().catch(() => {});

    // Start BullMQ notification worker (fail-safe: logs warning if Redis unavailable)
    startNotificationWorker();

    // Start quotation snapshot worker (fail-safe too)
    startQuotationWorker();

    // Start automated follow-up reminder scheduler
    startFollowUpReminderScheduler();

    server.listen(env.APP.PORT, () => {
        console.log(`
=========================================
 ${env.APP.NAME} API
 Environment : ${env.APP.NODE_ENV}
 Port        : ${env.APP.PORT}
=========================================
`);
    });
}

startServer();