import "dotenv/config";
import readline from "readline";
import pool from "../packages/connection.js";
import { redisClient } from "../packages/redis/index.js";

/**
 * Deletes all users, roles, and franchise tenants EXCEPT:
 * - Head Office tenant(s) (type = 0)
 * - Head Office Master role(s)
 * - Head Office Admin/Owner user(s) (is_owner = 1 or Master role)
 *
 * Afterwards, run `npm run seed:roles` to recreate all default roles.
 */

async function confirmPrompt(message: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(message, (answer) => {
      rl.close();
      const trimmed = answer.trim().toLowerCase();
      resolve(trimmed === "y" || trimmed === "yes");
    });
  });
}

async function safeDelete(
  client: any,
  tableName: string,
  whereClause: string,
  params: any[] = [],
): Promise<{ rowCount: number; existed: boolean }> {
  const check = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
    [tableName],
  );
  if ((check.rowCount ?? 0) === 0) {
    return { rowCount: 0, existed: false };
  }
  const result = await client.query(`DELETE FROM "${tableName}" WHERE ${whereClause}`, params);
  return { rowCount: result.rowCount ?? 0, existed: true };
}

async function run() {
  const isForce = process.argv.includes("--force") || process.argv.includes("-f");

  console.log("================================================================");
  console.log("  SOLAR CRM - RESET USERS, FRANCHISES & ROLES                   ");
  console.log("================================================================");
  console.log("⚠️  WARNING: This will PERMANENTLY delete:");
  console.log("   - All Franchise tenants (type != 0) & franchise details/docs");
  console.log("   - All Users except Head Office Admin / Owner");
  console.log("   - All Roles & role permissions except Head Office Master role");
  console.log("");
  console.log("🔒 PRESERVED:");
  console.log("   - Head Office tenant (type = 0)");
  console.log("   - Head Office Master role");
  console.log("   - Head Office Admin / Owner user(s)");
  console.log("================================================================\n");

  if (!isForce) {
    const confirmed = await confirmPrompt('Are you sure you want to proceed? (Type "yes" or "y" to confirm): ');
    if (!confirmed) {
      console.log("\n❌ Operation cancelled. No data was deleted.\n");
      process.exit(0);
    }
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const hoRes = await client.query<{ uid: string; code: string; name: string }>(
      `SELECT uid, code, name FROM tenants WHERE type = 0 AND is_deleted = 0`,
    );
    const headOfficeUids = hoRes.rows.map((r) => r.uid);
    if (headOfficeUids.length === 0) {
      throw new Error("No active Head Office tenant (type = 0) found. Aborting.");
    }

    const masterRoleRes = await client.query<{ uid: string; name: string }>(
      `SELECT uid, name FROM roles
       WHERE tenant_uid = ANY($1::varchar[])
         AND LOWER(TRIM(name)) = 'master'
         AND is_deleted = 0`,
      [headOfficeUids],
    );
    const masterRoleUids = masterRoleRes.rows.map((r) => r.uid);

    const adminRes = await client.query<{ uid: string; email: string }>(
      `SELECT uid, email FROM users
       WHERE tenant_uid = ANY($1::varchar[])
         AND is_deleted = 0
         AND (is_owner = 1 OR role_uid = ANY($2::varchar[]))`,
      [headOfficeUids, masterRoleUids],
    );
    const adminUids = adminRes.rows.map((r) => r.uid);
    if (adminUids.length === 0) {
      throw new Error("No Head Office Admin/Owner user found. Aborting to prevent lockout.");
    }

    console.log(`🔒 Preserving Head Office tenant(s): ${hoRes.rows.map((r) => `${r.name} (${r.code})`).join(", ")}`);
    console.log(`🔒 Preserving Admin user(s): ${adminRes.rows.map((r) => r.email).join(", ")}\n`);

    const steps: Array<{ label: string; table: string; where: string; params: any[] }> = [
      { label: "User Sessions", table: "user_sessions", where: "user_uid::text != ALL($1::text[])", params: [adminUids] },
      { label: "Device Tokens", table: "device_tokens", where: "user_uid::text != ALL($1::text[])", params: [adminUids] },
      { label: "User Menu Permissions", table: "user_menu_permissions", where: "user_uid::text != ALL($1::text[])", params: [adminUids] },
      { label: "User Feature Permissions", table: "user_feature_permissions", where: "user_uid::text != ALL($1::text[])", params: [adminUids] },
      { label: "Users", table: "users", where: "uid::text != ALL($1::text[])", params: [adminUids] },
      { label: "Role Menu Permissions", table: "role_menu_permissions", where: "role_uid::text != ALL($1::text[])", params: [masterRoleUids] },
      { label: "Role Feature Permissions", table: "role_feature_permissions", where: "role_uid::text != ALL($1::text[])", params: [masterRoleUids] },
      { label: "Roles", table: "roles", where: "uid::text != ALL($1::text[])", params: [masterRoleUids] },
      { label: "Franchise Owner Details", table: "franchise_owner_details", where: "tenant_uid::text != ALL($1::text[])", params: [headOfficeUids] },
      { label: "Franchise Business Details", table: "franchise_business_details", where: "tenant_uid::text != ALL($1::text[])", params: [headOfficeUids] },
      { label: "Franchise Documents", table: "franchise_documents", where: "tenant_uid::text != ALL($1::text[])", params: [headOfficeUids] },
      { label: "Franchise Service Areas", table: "franchise_service_areas", where: "tenant_uid::text != ALL($1::text[])", params: [headOfficeUids] },
      { label: "Franchise Tenants", table: "tenants", where: "uid::text != ALL($1::text[])", params: [headOfficeUids] },
    ];

    for (const step of steps) {
      const res = await safeDelete(client, step.table, step.where, step.params);
      if (res.existed) {
        console.log(`  ✔ ${step.label}: deleted ${res.rowCount} row(s)`);
      }
    }

    await client.query("COMMIT");

    try {
      if (redisClient && redisClient.status === "ready") {
        const keys = await redisClient.keys("cache:perm:*");
        if (keys.length > 0) {
          await redisClient.del(...keys);
          console.log(`\n✔ Invalidated ${keys.length} cached permission entries in Redis.`);
        }
      }
    } catch {
      // Ignore Redis flush errors if Redis is not connected
    }

    console.log("\n✅ Reset completed! Run `npm run seed:roles` next to recreate default roles.\n");
    process.exit(0);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("\n❌ Reset failed:", error);
    process.exit(1);
  } finally {
    client.release();
  }
}

run();
