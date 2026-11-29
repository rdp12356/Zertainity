import fs from "fs";
import path from "path";
import util from "util";
import vm from "vm";
import { saveAdminUserProfile, AdminProfileSupabaseLike } from "@/lib/adminUserProfile";

const ROOT = path.resolve(__dirname, "../..");
const OWNER_ID = "00000000-0000-4000-8000-000000000001";
const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_ID = "22222222-2222-4222-8222-222222222222";

class SimHeaders {
  private readonly map = new Map<string, string>();
  constructor(init?: Record<string, string>) {
    if (init) {
      for (const [k, v] of Object.entries(init)) this.map.set(k.toLowerCase(), String(v));
    }
  }
  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null;
  }
}

class SimRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: SimHeaders;
  private readonly rawBody: string;
  constructor(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) {
    this.url = url;
    this.method = init?.method ?? "GET";
    this.headers = new SimHeaders(init?.headers);
    this.rawBody = init?.body ?? "";
  }
  async text() {
    return this.rawBody;
  }
  async json() {
    return JSON.parse(this.rawBody);
  }
}

class SimResponse {
  readonly status: number;
  readonly headers: SimHeaders;
  private readonly bodyText: string;
  constructor(body?: string | null, init?: { status?: number; headers?: Record<string, string> }) {
    this.bodyText = body ?? "";
    this.status = init?.status ?? 200;
    this.headers = new SimHeaders(init?.headers);
  }
  async text() {
    return this.bodyText;
  }
  async json() {
    return JSON.parse(this.bodyText);
  }
}

function makeJwt(sub: string) {
  const payload = Buffer.from(JSON.stringify({ sub })).toString("base64url");
  return `hdr.${payload}.sig`;
}

function loadEdgeFn(
  relPath: string,
  supabaseAdmin: Record<string, unknown>,
  opts?: { rateLimitAllowed?: boolean; rateLimitStatus?: 200 | 429 | 503 }
) {
  const ts = require("typescript");
  const raw = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const stripped = raw
    .replace(/import\s+\{[^}]*\}\s+from\s+['"]https:\/\/esm\.sh\/@supabase\/supabase-js[^'"]+['"];?\s*/g, "")
    .replace(/import\s+[\s\S]*?from\s+['"]\.\.\/_shared\/[^'"]+['"];?\s*/g, "");

  const transpiled = ts.transpileModule(stripped, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let handler: ((req: SimRequest) => Promise<SimResponse>) | null = null;
  const moduleObj = { exports: {} };
  const rlAllowed = opts?.rateLimitAllowed ?? true;
  const rlStatus = opts?.rateLimitStatus ?? 200;

  const ctx = vm.createContext({
    module: moduleObj,
    exports: moduleObj.exports,
    Deno: {
      serve: (fn: (req: SimRequest) => Promise<SimResponse>) => {
        handler = fn;
      },
      env: {
        get: (k: string) => (k === "SUPABASE_URL" ? "https://staging.supabase.co" : "srv-key"),
      },
    },
    createClient: () => supabaseAdmin,
    corsHeadersFor: (origin: string | null) => ({
      "Access-Control-Allow-Origin": origin ?? "https://www.zertainity.in",
      Vary: "Origin",
    }),
    checkRateLimit: async () => ({
      allowed: rlAllowed,
      statusCode: rlStatus,
      error: rlAllowed ? undefined : "Rate limit error",
      mode: rlAllowed ? "distributed" : "fail_closed",
    }),
    getTrustedClientIp: () => "198.51.100.12",
    Response: SimResponse,
    Request: SimRequest,
    Headers: SimHeaders,
    TextEncoder: util.TextEncoder,
    fetch: jest.fn(async () => new SimResponse(JSON.stringify({ ok: true }), { status: 200 })),
    console: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    Date,
    Promise,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
  });
  vm.runInContext(transpiled, ctx);
  if (!handler) throw new Error(`No Deno.serve handler in ${relPath}`);
  return handler;
}

describe("Phase 15 Admin Profile Editing & update-user-profile Parity Tests", () => {
  test("Admin.tsx uses audited saveAdminUserProfile helper rather than direct client user_profiles.update()", () => {
    const adminSrc = fs.readFileSync(path.join(ROOT, "src/pages/Admin.tsx"), "utf8");
    expect(adminSrc).toContain("saveAdminUserProfile");
    const fnSlice = adminSrc.slice(
      adminSrc.indexOf("const handleSaveUserProfile"),
      adminSrc.indexOf("─── CAREER CRUD")
    );
    expect(fnSlice).not.toContain("from('user_profiles').update");
  });

  test("saveAdminUserProfile calls update-user-profile with targetUserId and refreshes only on verified success", async () => {
    const toast = jest.fn();
    const onSaved = jest.fn();
    const refreshUsers = jest.fn().mockResolvedValue(undefined);
    const invoke = jest.fn().mockResolvedValue({ data: { success: true, updated: 1 }, error: null });
    const supabaseClient: AdminProfileSupabaseLike = {
      auth: {
        getSession: jest.fn().mockResolvedValue({
          data: { session: { access_token: "admin-jwt" } },
          error: null,
        }),
      },
      functions: { invoke },
    };

    const ok = await saveAdminUserProfile({
      targetUserId: TARGET_ID,
      display_name: " Updated Name ",
      phone_number: "",
      location: "Bengaluru",
      bio: "Engineering track",
      supabaseClient,
      onSaved,
      refreshUsers,
      toast,
    });

    expect(ok).toBe(true);
    expect(invoke).toHaveBeenCalledWith("update-user-profile", {
      headers: { Authorization: "Bearer admin-jwt" },
      body: {
        targetUserId: TARGET_ID,
        display_name: "Updated Name",
        phone_number: null,
        location: "Bengaluru",
        bio: "Engineering track",
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(refreshUsers).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Success" }));
  });

  test("saveAdminUserProfile rejects oversized input & preserves modal/list on failure without false success", async () => {
    const toast = jest.fn();
    const onSaved = jest.fn();
    const refreshUsers = jest.fn();
    const invoke = jest.fn().mockResolvedValue({
      data: null,
      error: {
        message: "non-2xx",
        context: { json: async () => ({ error: "Administrator access required" }) },
      },
    });
    const supabaseClient: AdminProfileSupabaseLike = {
      auth: {
        getSession: jest.fn().mockResolvedValue({
          data: { session: { access_token: "user-jwt" } },
          error: null,
        }),
      },
      functions: { invoke },
    };

    // Oversized bio fails before calling backend
    const tooLong = await saveAdminUserProfile({
      targetUserId: TARGET_ID,
      display_name: "A",
      phone_number: "",
      location: "",
      bio: "x".repeat(2001),
      supabaseClient,
      onSaved,
      refreshUsers,
      toast,
    });
    expect(tooLong).toBe(false);
    expect(invoke).not.toHaveBeenCalled();

    // Backend 403 preserves modal and skips refresh
    const failed = await saveAdminUserProfile({
      targetUserId: TARGET_ID,
      display_name: "A",
      phone_number: "",
      location: "",
      bio: "Valid bio",
      supabaseClient,
      onSaved,
      refreshUsers,
      toast,
    });
    expect(failed).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(refreshUsers).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({
      title: "Error",
      description: "Administrator access required",
      variant: "destructive",
    });
  });

  test("update-user-profile enforces verified email JWT, admin/owner role, rate-limit fail-closed, actor binding, and safe RPC error handling", async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const rolesByUser: Record<string, string[]> = {
      [ADMIN_ID]: ["admin"],
      [TARGET_ID]: ["user"],
    };
    let emailConfirmed = true;
    let rpcError: { message: string } | null = null;

    const supabaseAdmin = {
      auth: {
        getUser: async (jwt: string) => {
          const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).sub;
          return {
            data: { user: { id: sub, email_confirmed_at: emailConfirmed ? "2026-10-27T00:00:00Z" : null } },
            error: null,
          };
        },
      },
      from: (table: string) => {
        let uid = "";
        const chain: Record<string, any> = {
          select: () => chain,
          eq: (_col: string, val: string) => {
            uid = val;
            return chain;
          },
          in: () => chain,
          maybeSingle: () =>
            Promise.resolve({
              data: table === "suspended_users" ? null : null,
              error: null,
            }),
          limit: () =>
            Promise.resolve({
              data: (rolesByUser[uid] ?? []).filter((r) => r === "admin" || r === "owner").map((role) => ({ role })),
              error: null,
            }),
        };
        return chain;
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (rpcError) return { data: null, error: rpcError };
        return { data: true, error: null };
      },
    };

    const fn = loadEdgeFn("supabase/functions/update-user-profile/index.ts", supabaseAdmin);

    // Unconfirmed email -> 401
    emailConfirmed = false;
    expect(
      (
        await fn(
          new SimRequest("https://edge.local/update-user-profile", {
            method: "POST",
            headers: { Authorization: `Bearer ${makeJwt(ADMIN_ID)}` },
            body: JSON.stringify({ targetUserId: TARGET_ID, display_name: "Test" }),
          })
        )
      ).status
    ).toBe(401);
    emailConfirmed = true;

    // Student caller -> 403
    expect(
      (
        await fn(
          new SimRequest("https://edge.local/update-user-profile", {
            method: "POST",
            headers: { Authorization: `Bearer ${makeJwt(TARGET_ID)}` },
            body: JSON.stringify({ targetUserId: TARGET_ID, display_name: "Test" }),
          })
        )
      ).status
    ).toBe(403);

    // Admin caller with all allowed fields plus extra spoofed fields -> ignores spoofed fields, binds p_actor_user_id strictly to ADMIN_ID
    const okRes = await fn(
      new SimRequest("https://edge.local/update-user-profile", {
        method: "POST",
        headers: { Authorization: `Bearer ${makeJwt(ADMIN_ID)}` },
        body: JSON.stringify({
          targetUserId: TARGET_ID,
          p_actor_user_id: OWNER_ID,
          role: "owner",
          email: "spoof@evil.example",
          display_name: "Approved Name",
          phone_number: "+91 98765 43210",
          location: "Kochi, IN",
          bio: "Updated counselor notes",
        }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(rpcCalls[0]).toEqual({
      fn: "admin_update_profile_audited",
      args: {
        p_actor_user_id: ADMIN_ID,
        p_target_user_id: TARGET_ID,
        p_changes: {
          display_name: "Approved Name",
          phone_number: "+91 98765 43210",
          location: "Kochi, IN",
          bio: "Updated counselor notes",
        },
      },
    });

    // RPC internal database error does not leak internal details
    rpcError = { message: "relation public.audit_log trigger fault" };
    const failRes = await fn(
      new SimRequest("https://edge.local/update-user-profile", {
        method: "POST",
        headers: { Authorization: `Bearer ${makeJwt(ADMIN_ID)}` },
        body: JSON.stringify({ targetUserId: TARGET_ID, bio: "Bio" }),
      })
    );
    expect(failRes.status).toBe(500);
    expect(await failRes.text()).not.toContain("audit_log trigger fault");

    // Rate-limit DB outage fails closed (503)
    const fnRlDown = loadEdgeFn("supabase/functions/update-user-profile/index.ts", supabaseAdmin, {
      rateLimitAllowed: false,
      rateLimitStatus: 503,
    });
    expect(
      (
        await fnRlDown(
          new SimRequest("https://edge.local/update-user-profile", {
            method: "POST",
            headers: { Authorization: `Bearer ${makeJwt(ADMIN_ID)}` },
            body: JSON.stringify({ targetUserId: TARGET_ID, bio: "Bio" }),
          })
        )
      ).status
    ).toBe(503);
  });
});

describe("Phase 15 Edge Function Error-Leak Hardening Tests (update-user-role & fleet)", () => {
  test("update-user-role hides internal Postgres errors, blocks unauthorized/invalid requests, and logs trusted IP on success", async () => {
    const auditLogs: Array<Record<string, unknown>> = [];
    let failInsert = false;
    const rolesByUser: Record<string, string[]> = {
      [OWNER_ID]: ["owner"],
      [ADMIN_ID]: ["admin"],
      [TARGET_ID]: ["user"],
    };

    const supabaseAdmin = {
      auth: {
        getUser: async (jwt: string) => {
          const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).sub;
          return { data: { user: { id: sub, email: `${sub}@example.com`, email_confirmed_at: "2026-11-29T00:00:00Z" } }, error: null };
        },
        admin: {
          getUserById: async (uid: string) => ({ data: { user: { id: uid, email: "target@example.com" } }, error: null }),
        },
      },
      rpc: async (fnName: string, params: Record<string, unknown>) => {
        if (fnName === "owner_replace_user_role") {
          if (failInsert) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint "user_roles_pkey"' } };
          }
          auditLogs.push({
            user_id: params.p_actor_user_id,
            target_user_id: params.p_target_user_id,
            action: "role_changed",
            after_snapshot: { role: params.p_next_role },
          });
          return { data: true, error: null };
        }
        return { data: true, error: null };
      },
      from: (table: string) => {
        let uid = "";
        let roleEq = "";
        const chain: Record<string, any> = {
          select: () => chain,
          delete: () => chain,
          eq: (col: string, val: string) => {
            if (col === "user_id") uid = val;
            if (col === "role") roleEq = val;
            return chain;
          },
          maybeSingle: async () => ({ data: table === "suspended_users" ? null : null, error: null }),
          insert: async (row: Record<string, unknown>) => {
            if (table === "user_roles" && failInsert) {
              return { error: { message: 'duplicate key value violates unique constraint "user_roles_pkey"' } };
            }
            if (table === "audit_log") auditLogs.push(row);
            return { error: null };
          },
          then: (res: (v: unknown) => unknown) => {
            if (table === "suspended_users") {
              return Promise.resolve({ data: null, error: null }).then(res);
            }
            const list = (rolesByUser[uid] ?? []).filter((r) => !roleEq || r === roleEq);
            return Promise.resolve({ data: list.map((role) => ({ role })), error: null }).then(res);
          },
        };
        return chain;
      },
    };

    const fn = loadEdgeFn("supabase/functions/update-user-role/index.ts", supabaseAdmin);

    // Non-owner admin caller -> 403
    expect(
      (
        await fn(
          new SimRequest("https://edge.local/update-user-role", {
            method: "POST",
            headers: { Authorization: `Bearer ${makeJwt(ADMIN_ID)}` },
            body: JSON.stringify({ userId: TARGET_ID, newRole: "editor" }),
          })
        )
      ).status
    ).toBe(403);

    // Invalid role -> 400
    expect(
      (
        await fn(
          new SimRequest("https://edge.local/update-user-role", {
            method: "POST",
            headers: { Authorization: `Bearer ${makeJwt(OWNER_ID)}` },
            body: JSON.stringify({ userId: TARGET_ID, newRole: "superadmin" }),
          })
        )
      ).status
    ).toBe(400);

    // Self role change -> 400
    expect(
      (
        await fn(
          new SimRequest("https://edge.local/update-user-role", {
            method: "POST",
            headers: { Authorization: `Bearer ${makeJwt(OWNER_ID)}` },
            body: JSON.stringify({ userId: OWNER_ID, newRole: "admin" }),
          })
        )
      ).status
    ).toBe(400);

    // DB constraint error -> 500 without exposing Postgres constraint name
    failInsert = true;
    const dbErrRes = await fn(
      new SimRequest("https://edge.local/update-user-role", {
        method: "POST",
        headers: { Authorization: `Bearer ${makeJwt(OWNER_ID)}` },
        body: JSON.stringify({ userId: TARGET_ID, newRole: "editor" }),
      })
    );
    expect(dbErrRes.status).toBe(500);
    const dbErrText = await dbErrRes.text();
    expect(dbErrText).not.toContain("user_roles_pkey");
    expect(dbErrText).toContain("Unable to update user role");
    failInsert = false;

    // Valid owner role grant -> 200 & trusted IP recorded in audit_log
    const okRes = await fn(
      new SimRequest("https://edge.local/update-user-role", {
        method: "POST",
        headers: { Authorization: `Bearer ${makeJwt(OWNER_ID)}` },
        body: JSON.stringify({ userId: TARGET_ID, newRole: "editor" }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(auditLogs.some((entry) =>
      entry.user_id === OWNER_ID &&
      entry.target_user_id === TARGET_ID &&
      entry.action === "role_changed" &&
      entry.ip_address === "198.51.100.12"
    )).toBe(true);
  });

  test("No Edge Function echoes raw exception error.message values in HTTP responses", () => {
    const fnDir = path.join(ROOT, "supabase/functions");
    const entries = fs.readdirSync(fnDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "_shared");
    expect(entries.length).toBe(20);
    for (const d of entries) {
      const code = fs.readFileSync(path.join(fnDir, d.name, "index.ts"), "utf8");
      expect(code).not.toMatch(/JSON\.stringify\(\{\s*error:\s*(?:error\.message|err\.message|errorMessage|inviteError\.message)/);
    }
  });
});
