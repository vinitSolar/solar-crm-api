import { test } from "node:test";
import assert from "node:assert/strict";
import { UserService } from "../dist/apps/api/src/modules/users/services/user.service.js";
import { CustomError } from "../dist/apps/api/src/middlewares/error.middleware.js";

function makeUser(overrides = {}) {
    return {
        id: 1,
        uid: "user-1",
        tenantUid: "tenant-1",
        roleUid: "role-1",
        firstName: "Asha",
        lastName: "Patel",
        email: "asha@example.com",
        password: "hashed-password",
        lastLogin: null,
        isActive: 1,
        isOwner: 0,
        isDeleted: 0,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
        createdBy: "admin-1",
        updatedBy: null,
        deletedBy: null,
        roleName: "Sales Executive",
        ...overrides,
    };
}

function createMockRepo(options = {}) {
    const user = options.user ?? makeUser();
    const assignments = options.assignments ?? { activeLeads: 0, activeProjects: 0 };
    let updateCalled = false;

    return {
        wasUpdateCalled: () => updateCalled,
        async getUserByUid(uid, tenantUid) {
            if (uid === user.uid && tenantUid === user.tenantUid) {
                return { ...user };
            }
            return null;
        },
        async getUserByEmail() {
            return null;
        },
        async getActiveAssignmentsCount() {
            return { ...assignments };
        },
        async updateUser(uid, tenantUid, payload) {
            updateCalled = true;
            return { ...user, ...payload };
        },
        async softDeleteUser() {
            return true;
        },
        async getPaginatedUsers() {
            return {
                users: [{ ...user, activeLeadsCount: assignments.activeLeads, activeProjectsCount: assignments.activeProjects }],
                total: 1,
            };
        },
        async getAllUsers() {
            return [{ ...user, activeLeadsCount: assignments.activeLeads, activeProjectsCount: assignments.activeProjects }];
        },
    };
}

test("prevents deactivating user when active leads are assigned", async () => {
    const repo = createMockRepo({ assignments: { activeLeads: 2, activeProjects: 0 } });
    const service = new UserService(repo);

    await assert.rejects(
        () => service.updateUser("user-1", "tenant-1", { isActive: 0 }, "admin-1"),
        (err) => {
            assert.ok(err instanceof CustomError);
            assert.equal(err.statusCode, 400);
            assert.equal(
                err.message,
                "Cannot deactivate user. This user has 2 active leads assigned. Please complete, close, or reassign them before deactivating this user."
            );
            assert.deepEqual(err.errors, [{ field: "leads", message: "User has 2 active leads assigned" }]);
            return true;
        }
    );
    assert.equal(repo.wasUpdateCalled(), false);
});

test("prevents deactivating user when active projects are assigned", async () => {
    const repo = createMockRepo({ assignments: { activeLeads: 0, activeProjects: 1 } });
    const service = new UserService(repo);

    await assert.rejects(
        () => service.updateUser("user-1", "tenant-1", { isActive: 0 }, "admin-1"),
        (err) => {
            assert.ok(err instanceof CustomError);
            assert.equal(err.statusCode, 400);
            assert.equal(
                err.message,
                "Cannot deactivate user. This user has 1 active project assigned. Please complete, close, or reassign them before deactivating this user."
            );
            assert.deepEqual(err.errors, [{ field: "projects", message: "User has 1 active project assigned" }]);
            return true;
        }
    );
    assert.equal(repo.wasUpdateCalled(), false);
});

test("prevents deactivating user when both active leads and active projects are assigned", async () => {
    const repo = createMockRepo({ assignments: { activeLeads: 3, activeProjects: 2 } });
    const service = new UserService(repo);

    await assert.rejects(
        () => service.updateUser("user-1", "tenant-1", { isActive: 0 }, "admin-1"),
        (err) => {
            assert.ok(err instanceof CustomError);
            assert.equal(err.statusCode, 400);
            assert.equal(
                err.message,
                "Cannot deactivate user. This user has 3 active leads and 2 active projects assigned. Please complete, close, or reassign them before deactivating this user."
            );
            assert.deepEqual(err.errors, [
                { field: "leads", message: "User has 3 active leads assigned" },
                { field: "projects", message: "User has 2 active projects assigned" },
            ]);
            return true;
        }
    );
    assert.equal(repo.wasUpdateCalled(), false);
});

test("allows deactivating user once all active leads and projects are completed, closed, or reassigned", async () => {
    const repo = createMockRepo({ assignments: { activeLeads: 0, activeProjects: 0 } });
    const service = new UserService(repo);

    const updated = await service.updateUser("user-1", "tenant-1", { isActive: 0 }, "admin-1");
    assert.equal(repo.wasUpdateCalled(), true);
    assert.equal(updated.isActive, 0);
});

test("allows editing non-status fields while user remains active with assigned leads/projects", async () => {
    const repo = createMockRepo({ assignments: { activeLeads: 2, activeProjects: 1 } });
    const service = new UserService(repo);

    const updated = await service.updateUser("user-1", "tenant-1", { firstName: "Asha Updated", isActive: 1 }, "admin-1");
    assert.equal(repo.wasUpdateCalled(), true);
    assert.equal(updated.firstName, "Asha Updated");
    assert.equal(updated.isActive, 1);
});

test("allows editing profile fields for an already-inactive user without blocking", async () => {
    const repo = createMockRepo({
        user: makeUser({ isActive: 0 }),
        assignments: { activeLeads: 1, activeProjects: 0 },
    });
    const service = new UserService(repo);

    const updated = await service.updateUser("user-1", "tenant-1", { firstName: "Edited", isActive: 0 }, "admin-1");
    assert.equal(repo.wasUpdateCalled(), true);
    assert.equal(updated.firstName, "Edited");
});

test("exposes activeLeadsCount and activeProjectsCount on getUserByUid and getAllUsersByTenant", async () => {
    const repo = createMockRepo({ assignments: { activeLeads: 4, activeProjects: 2 } });
    const service = new UserService(repo);

    const single = await service.getUserByUid("user-1", "tenant-1");
    assert.equal(single.activeLeadsCount, 4);
    assert.equal(single.activeProjectsCount, 2);

    const all = await service.getAllUsersByTenant("tenant-1", "all");
    assert.equal(all.length, 1);
    assert.equal(all[0].activeLeadsCount, 4);
    assert.equal(all[0].activeProjectsCount, 2);
});

