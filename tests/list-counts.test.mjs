import test from "node:test";
import assert from "node:assert/strict";
import { LeadRepository } from "../apps/api/src/modules/leads/repositories/lead.repository.ts";
import { ProjectRepository } from "../apps/api/src/modules/projects/repositories/project.repository.ts";
import { LeadService } from "../apps/api/src/modules/leads/services/lead.service.ts";
import { ProjectService } from "../apps/api/src/modules/projects/services/project.service.ts";

test("LeadRepository.getLeadsCursor computes real total, allCount, and statusCounts when only 10 leads are loaded", async () => {
  const queries = [];
  const sampleRows = Array.from({ length: 11 }, (_, idx) => ({
    id: String(100 - idx),
    uid: `lead-${idx + 1}`,
    tenantUid: "t-1",
    leadNumber: `SS000${20 - idx}`,
    firstName: `Lead${idx + 1}`,
    lastName: "User",
    mobileNumber: `98980000${String(idx).padStart(2, "0")}`,
    alternateNumber: null,
    email: null,
    address: null,
    landmark: null,
    locality: null,
    state: "Gujarat",
    city: "Ahmedabad",
    pinCode: "380015",
    monthlyBillAmount: 5000,
    systemSize: 3,
    followUpDate: null,
    leadSourceUid: "src-1",
    statusUid: idx < 6 ? "status-new" : "status-followup",
    assignedTo: "u-1",
    category: 1,
    isQuickLead: 0,
    remarks: null,
    isActive: 1,
    isDeleted: 0,
    createdAt: new Date(Date.now() - idx * 60_000),
    updatedAt: new Date(Date.now() - idx * 60_000),
  }));

  const mockPool = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes("GROUP BY l.status_uid")) {
        return {
          rows: [
            { statusUid: "status-new", cnt: 8 },
            { statusUid: "status-followup", cnt: 7 },
            { statusUid: "status-quoted", cnt: 5 },
          ],
        };
      }
      return { rows: [...sampleRows] };
    },
  };

  const repo = new LeadRepository(mockPool);
  const service = new LeadService(
    repo,
    {},
    {},
    {},
    {},
    { async getRoleByUid() { return { show_all_leads: 1 }; } },
  );

  // Unfiltered first page (limit: 10 out of 20)
  const page1 = await service.getLeadsCursor("t-1", "u-1", "r-1", { limit: 10 });
  assert.equal(page1.data.length, 10);
  assert.equal(page1.pagination.hasMore, true);
  assert.equal(page1.pagination.total, 20);
  assert.equal(page1.pagination.allCount, 20);
  assert.deepEqual(page1.pagination.statusCounts, {
    "status-new": 8,
    "status-followup": 7,
    "status-quoted": 5,
  });

  // Filtered by specific status keeps allCount=20 & statusCounts across statuses while total=5
  const filteredPage = await service.getLeadsCursor("t-1", "u-1", "r-1", { limit: 10, statusUid: "status-quoted" });
  assert.equal(filteredPage.pagination.total, 5);
  assert.equal(filteredPage.pagination.allCount, 20);
  assert.equal(filteredPage.pagination.statusCounts["status-new"], 8);

  // Subsequent cursor scroll skips re-counting and binds numeric cursor id + exact DB created_at lookup
  const page2 = await service.getLeadsCursor("t-1", "u-1", "r-1", {
    limit: 10,
    cursor: page1.pagination.nextCursor,
  });
  assert.equal(page2.pagination.total, undefined);
  const cursorQuery = queries.find((q) => q.sql.includes("SELECT created_at FROM leads WHERE id ="));
  assert.ok(cursorQuery, "Cursor query should compare against exact DB created_at via cursor row id");
  assert.ok(cursorQuery.params.includes(Number(sampleRows[9].id)));
});

test("ProjectRepository.getPaginated returns real total, allCount, and statusCounts across project statuses", async () => {
  const mockPool = {
    async query(sql) {
      if (sql.includes("GROUP BY p.project_status_uid")) {
        return {
          rows: [
            { statusUid: "ps-new", cnt: 9 },
            { statusUid: "ps-install", cnt: 6 },
          ],
        };
      }
      return {
        rows: Array.from({ length: 10 }, (_, idx) => ({
          id: String(idx + 1),
          uid: `proj-${idx + 1}`,
          tenantUid: "t-1",
          leadUid: `lead-${idx + 1}`,
          quotationUid: `q-${idx + 1}`,
          projectNumber: `PRJ00000${idx + 1}`,
          projectName: `Project ${idx + 1}`,
          projectStatusUid: idx < 6 ? "ps-new" : "ps-install",
          projectManagerUid: null,
          projectDate: new Date(),
          remarks: null,
          isActive: 1,
          isDeleted: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      };
    },
  };

  const repo = new ProjectRepository(mockPool);
  const service = new ProjectService(repo, {}, {}, {}, {}, {}, {}, {}, {});

  const res = await service.getProjectsPaginated("t-1", { page: 1, limit: 10, projectStatusUid: "ps-install" });
  assert.equal(res.data.length, 10);
  assert.equal(res.meta.total, 6);
  assert.equal(res.meta.allCount, 15);
  assert.deepEqual(res.meta.statusCounts, { "ps-new": 9, "ps-install": 6 });
});

