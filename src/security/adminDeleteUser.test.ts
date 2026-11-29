import fs from "fs";
import path from "path";
import { deleteAdminUser, AdminDeleteSupabaseLike } from "@/lib/adminUserDeletion";

const STUDENT_ID = "22222222-2222-4222-8222-222222222222";
const STUDENT_EMAIL = "student@example.com";

describe("Phase 14 Admin Delete-User Frontend Contract & UI State Tests", () => {
  test("Admin.tsx delegates handleDeleteUser to deleteAdminUser without deprecated { user_id } or premature client deletes", () => {
    const adminSrc = fs.readFileSync(path.resolve(__dirname, "../pages/Admin.tsx"), "utf8");
    expect(adminSrc).toContain("deleteAdminUser");
    expect(adminSrc).not.toMatch(/body:\s*\{\s*user_id:/);
    // Ensure handleDeleteUser block does not pre-delete user_roles/user_profiles/suspended_users client-side
    const fnSlice = adminSrc.slice(adminSrc.indexOf("const handleDeleteUser"), adminSrc.indexOf("─── COLLEGE CRUD"));
    expect(fnSlice).not.toContain("from('user_roles').delete()");
    expect(fnSlice).not.toContain("from('user_profiles').delete()");
    expect(fnSlice).not.toContain("from('suspended_users').delete()");
  });

  test("Sends canonical { userId } payload, removes user from UI, refreshes list, and shows success toast only on verified 200", async () => {
    let users = [{ id: STUDENT_ID, email: STUDENT_EMAIL }];
    const toast = jest.fn();
    const invoke = jest.fn().mockResolvedValue({ data: { success: true }, error: null });
    const refreshUsers = jest.fn().mockResolvedValue(undefined);
    const supabaseClient: AdminDeleteSupabaseLike = {
      auth: {
        getSession: jest.fn().mockResolvedValue({
          data: { session: { access_token: "owner-jwt-token" } },
          error: null,
        }),
      },
      functions: { invoke },
    };

    const ok = await deleteAdminUser({
      uid: STUDENT_ID,
      email: STUDENT_EMAIL,
      supabaseClient,
      onUserRemoved: (deletedId) => {
        users = users.filter((u) => u.id !== deletedId);
      },
      refreshUsers,
      toast,
    });

    expect(ok).toBe(true);
    expect(invoke).toHaveBeenCalledWith("delete-user", {
      headers: { Authorization: "Bearer owner-jwt-token" },
      body: { userId: STUDENT_ID },
    });
    expect(users).toHaveLength(0);
    expect(refreshUsers).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "User Deleted" }));
  });

  test("Failed Edge Function response preserves UI user list, skips refresh, and shows destructive error toast", async () => {
    let users = [{ id: STUDENT_ID, email: STUDENT_EMAIL }];
    const toast = jest.fn();
    const refreshUsers = jest.fn();
    const invoke = jest.fn().mockResolvedValue({
      data: null,
      error: {
        message: "Edge Function returned a non-2xx status code",
        context: { json: async () => ({ error: "Only owners can delete users" }) },
      },
    });
    const supabaseClient: AdminDeleteSupabaseLike = {
      auth: {
        getSession: jest.fn().mockResolvedValue({
          data: { session: { access_token: "admin-jwt-token" } },
          error: null,
        }),
      },
      functions: { invoke },
    };

    const ok = await deleteAdminUser({
      uid: STUDENT_ID,
      email: STUDENT_EMAIL,
      supabaseClient,
      onUserRemoved: (deletedId) => {
        users = users.filter((u) => u.id !== deletedId);
      },
      refreshUsers,
      toast,
    });

    expect(ok).toBe(false);
    expect(users).toHaveLength(1);
    expect(refreshUsers).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "User Deleted" }));
    expect(toast).toHaveBeenCalledWith({
      title: "Deletion Failed",
      description: "Only owners can delete users",
      variant: "destructive",
    });
  });

  test("Invalid UUID and missing session fail fast without calling delete-user", async () => {
    const toast = jest.fn();
    const invoke = jest.fn();
    const refreshUsers = jest.fn();
    const supabaseClient: AdminDeleteSupabaseLike = {
      auth: {
        getSession: jest.fn().mockResolvedValue({ data: { session: null }, error: null }),
      },
      functions: { invoke },
    };

    const badUuidOk = await deleteAdminUser({
      uid: "usr-owner-0",
      email: "bad@example.com",
      supabaseClient,
      onUserRemoved: jest.fn(),
      refreshUsers,
      toast,
    });
    expect(badUuidOk).toBe(false);
    expect(invoke).not.toHaveBeenCalled();

    const noSessionOk = await deleteAdminUser({
      uid: STUDENT_ID,
      email: STUDENT_EMAIL,
      supabaseClient,
      onUserRemoved: jest.fn(),
      refreshUsers,
      toast,
    });
    expect(noSessionOk).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    expect(refreshUsers).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Authentication Required", variant: "destructive" }));
  });
});
