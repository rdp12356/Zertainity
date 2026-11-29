import crypto from "crypto";
import fs from "fs";
import path from "path";
import util from "util";
import vm from "vm";

const ROOT = path.resolve(__dirname, "../..");

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

// ─── 1. Offline PostgreSQL FK & Migration 3 Catalog Simulator ─────────────────

type DeleteRule = "a" | "r" | "c" | "n"; // NO ACTION, RESTRICT, CASCADE, SET NULL

interface SimColumn {
  type: "uuid" | "text";
  notNull: boolean;
}

interface SimFk {
  name: string;
  column: string;
  refTable: string;
  refColumn: string;
  deleteRule: DeleteRule;
  validated: boolean;
}

interface SimTable {
  columns: Record<string, SimColumn>;
  fks: SimFk[];
  rows: Array<Record<string, unknown>>;
}

interface SimDb {
  authUsers: Set<string>;
  tables: Record<string, SimTable>;
  droppedConstraints: string[];
  addedConstraints: string[];
}

function createFreshDb(options?: {
  withExtraBlockingFk?: boolean;
  withCompliantFk?: boolean;
  withWrongTargetFk?: boolean;
  withOrphans?: boolean;
}): SimDb {
  const users = new Set(["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]);

  const db: SimDb = {
    authUsers: users,
    droppedConstraints: [],
    addedConstraints: [],
    tables: {
      "public.suspended_users": {
        columns: { suspended_by: { type: "uuid", notNull: false } },
        fks: [
          {
            name: "suspended_users_suspended_by_fkey",
            column: "suspended_by",
            refTable: "auth.users",
            refColumn: "id",
            deleteRule: options?.withCompliantFk ? "n" : "a",
            validated: true,
          },
        ],
        rows: [{ user_id: "22222222-2222-4222-8222-222222222222", suspended_by: "11111111-1111-4111-8111-111111111111" }],
      },
      "public.site_settings": {
        columns: { updated_by: { type: "uuid", notNull: false } },
        fks: [
          {
            name: "site_settings_updated_by_fkey",
            column: "updated_by",
            refTable: options?.withWrongTargetFk ? "public.legacy_users" : "auth.users",
            refColumn: options?.withWrongTargetFk ? "email" : "id",
            deleteRule: "a",
            validated: true,
          },
        ],
        rows: [{ key: "site_config", updated_by: "11111111-1111-4111-8111-111111111111" }],
      },
      "public.analysis_configurations": {
        columns: { created_by: { type: "uuid", notNull: false } },
        fks: [
          {
            name: "analysis_configurations_created_by_fkey",
            column: "created_by",
            refTable: "auth.users",
            refColumn: "id",
            deleteRule: "a",
            validated: true,
          },
        ],
        rows: [],
      },
      "public.analysis_results": {
        columns: { user_id: { type: "uuid", notNull: false } },
        fks: [
          {
            name: "analysis_results_user_id_fkey",
            column: "user_id",
            refTable: "auth.users",
            refColumn: "id",
            deleteRule: "a",
            validated: true,
          },
        ],
        rows: [{ id: "ar-1", user_id: "22222222-2222-4222-8222-222222222222" }],
      },
      "public.impersonations": {
        columns: {
          admin_id: { type: "uuid", notNull: !options?.withCompliantFk },
          target_user_id: { type: "uuid", notNull: !options?.withCompliantFk },
        },
        fks: options?.withCompliantFk
          ? [
              {
                name: "impersonations_admin_id_fkey",
                column: "admin_id",
                refTable: "auth.users",
                refColumn: "id",
                deleteRule: "n",
                validated: true,
              },
              {
                name: "impersonations_target_user_id_fkey",
                column: "target_user_id",
                refTable: "auth.users",
                refColumn: "id",
                deleteRule: "n",
                validated: true,
              },
            ]
          : [],
        rows: [{ id: "imp-1", admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "22222222-2222-4222-8222-222222222222" }],
      },
      "public.career_history": {
        columns: { user_id: { type: "uuid", notNull: true } },
        fks: options?.withExtraBlockingFk
          ? [
              {
                name: "career_history_user_id_fkey",
                column: "user_id",
                refTable: "auth.users",
                refColumn: "id",
                deleteRule: "c",
                validated: true,
              },
              {
                name: "z_legacy_restrict_fk",
                column: "user_id",
                refTable: "auth.users",
                refColumn: "id",
                deleteRule: "a",
                validated: true,
              },
            ]
          : [],
        rows: options?.withOrphans
          ? [{ id: "ch-orphan", user_id: "99999999-9999-4999-8999-999999999999" }]
          : [{ id: "ch-1", user_id: "22222222-2222-4222-8222-222222222222" }],
      },
    },
  };
  return db;
}

/** Parses exact ensure_auth_users_fk(...) calls from Migration 3 and executes them transactionally against SimDb. */
function executeMigration3AgainstSimDb(db: SimDb) {
  const sql = fs.readFileSync(
    path.join(ROOT, "supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql"),
    "utf8"
  );
  const callRegex = /SELECT\s+pg_temp\.ensure_auth_users_fk\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([nc])'::"char"\s*,\s*(true|false)\s*\)/g;
  const calls: Array<{ schema: string; table: string; column: string; name: string; action: DeleteRule; dropNotNull: boolean }> = [];
  let match: RegExpExecArray | null;
  while ((match = callRegex.exec(sql)) !== null) {
    calls.push({
      schema: match[1],
      table: match[2],
      column: match[3],
      name: match[4],
      action: match[5] as DeleteRule,
      dropNotNull: match[6] === "true",
    });
  }

  // Deep-clone state to mirror BEGIN ... COMMIT rollback semantics
  const snapshot = JSON.stringify({
    tables: db.tables,
    dropped: db.droppedConstraints,
    added: db.addedConstraints,
  });

  try {
    for (const c of calls) {
      const fqTable = `${c.schema}.${c.table}`;
      const tbl = db.tables[fqTable];
      if (!tbl) throw new Error(`Target table ${fqTable} does not exist`);
      const col = tbl.columns[c.column];
      if (!col) throw new Error(`Column ${fqTable}.${c.column} does not exist`);
      if (col.type !== "uuid") throw new Error(`Type mismatch on ${fqTable}.${c.column}`);

      if (c.dropNotNull && col.notNull) {
        col.notNull = false;
      }
      if (c.action === "n" && col.notNull) {
        throw new Error(`Column ${fqTable}.${c.column} is NOT NULL and cannot use ON DELETE SET NULL`);
      }

      let hasCompliant = false;
      const retained: SimFk[] = [];
      for (const fk of tbl.fks) {
        if (fk.column !== c.column) {
          retained.push(fk);
          continue;
        }
        if (!hasCompliant && fk.refTable === "auth.users" && fk.refColumn === "id" && fk.deleteRule === c.action && fk.validated) {
          hasCompliant = true;
          retained.push(fk);
        } else {
          db.droppedConstraints.push(`${fqTable}:${fk.name}`);
        }
      }
      tbl.fks = retained;

      if (hasCompliant) continue;

      const orphans = tbl.rows.filter((r) => r[c.column] != null && !db.authUsers.has(String(r[c.column]))).length;
      if (orphans > 0) {
        throw new Error(`Cannot add foreign key "${c.name}" on ${fqTable}.${c.column}: detected ${orphans} orphaned row(s)`);
      }

      tbl.fks.push({
        name: c.name,
        column: c.column,
        refTable: "auth.users",
        refColumn: "id",
        deleteRule: c.action,
        validated: true,
      });
      db.addedConstraints.push(`${fqTable}:${c.name}`);
    }
  } catch (err) {
    const parsed = JSON.parse(snapshot);
    db.tables = parsed.tables;
    db.droppedConstraints = parsed.dropped;
    db.addedConstraints = parsed.added;
    throw err;
  }
}

function simulateAuthUserDelete(db: SimDb, userId: string) {
  db.authUsers.delete(userId);
  for (const tbl of Object.values(db.tables)) {
    for (const fk of tbl.fks.filter((f) => f.refTable === "auth.users")) {
      if (fk.deleteRule === "a" || fk.deleteRule === "r") {
        if (tbl.rows.some((r) => r[fk.column] === userId)) {
          throw new Error(`RESTRICT blocks deleting ${userId}`);
        }
      } else if (fk.deleteRule === "n") {
        for (const r of tbl.rows) {
          if (r[fk.column] === userId) r[fk.column] = null;
        }
      } else if (fk.deleteRule === "c") {
        tbl.rows = tbl.rows.filter((r) => r[fk.column] !== userId);
      }
    }
  }
}

// ─── 2. Real Edge Function Sandbox Loader ────────────────────────────────────

class SimHeaders {
  private readonly map = new Map<string, string>();
  constructor(init?: Record<string, string>) {
    if (init) {
      for (const [k, v] of Object.entries(init)) {
        this.map.set(k.toLowerCase(), String(v));
      }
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

function loadEdgeFunction(relPath: string, supabaseAdmin: Record<string, unknown>, envMap: Record<string, string> = {}) {
  const ts = require("typescript");
  const raw = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const stripped = raw
    .replace(/import\s+\{[^}]*\}\s+from\s+['"]https:\/\/esm\.sh\/@supabase\/supabase-js[^'"]+['"];?\s*/g, "")
    .replace(/import\s+\{[^}]*\}\s+from\s+['"]https:\/\/esm\.sh\/resend[^'"]+['"];?\s*/g, "")
    .replace(/import\s+[\s\S]*?from\s+['"]\.\.\/_shared\/[^'"]+['"];?\s*/g, "");

  const transpiled = ts.transpileModule(stripped, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let registeredHandler: ((req: SimRequest) => Promise<SimResponse>) | null = null;
  const corsHeadersFor = (origin: string | null) => ({
    "Access-Control-Allow-Origin": origin ?? "https://zertainity.in",
    Vary: "Origin",
  });

  const moduleObj = { exports: {} };
  const ctx = vm.createContext({
    module: moduleObj,
    exports: moduleObj.exports,
    Deno: {
      serve: (fn: (req: SimRequest) => Promise<SimResponse>) => {
        registeredHandler = fn;
      },
      env: {
        get: (k: string) =>
          envMap[k] ?? (k === "SUPABASE_URL" ? "https://staging.supabase.co" : k === "SUPABASE_SERVICE_ROLE_KEY" ? "srv" : undefined),
      },
    },
    createClient: () => supabaseAdmin,
    Resend: class {
      emails = { send: async () => ({ id: "email-1" }) };
    },
    buildDeletionEmail: () => "<p>deleted</p>",
    corsHeadersFor,
    checkRateLimit: async () => ({ allowed: true, statusCode: 200, mode: "distributed" }),
    getTrustedClientIp: () => "203.0.113.10",
    Response: SimResponse,
    Request: SimRequest,
    Headers: SimHeaders,
    URL: globalThis.URL,
    crypto: crypto.webcrypto,
    TextEncoder: util.TextEncoder,
    TextDecoder: util.TextDecoder,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
    fetch: jest.fn(async () => new SimResponse(JSON.stringify({ ok: true }), { status: 200 })),
    console: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    Date,
    Promise,
    JSON,
    Array,
    Uint8Array,
    Math,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
  });

  vm.runInContext(transpiled, ctx);
  if (!registeredHandler) throw new Error(`No Deno.serve handler registered in ${relPath}`);
  return registeredHandler;
}

interface ImpersonationRow {
  id: string;
  token: string;
  admin_id: string | null;
  target_user_id: string | null;
  expires_at: string;
  used: boolean;
}

function createDeletionAndImpersonationDb(initialTokens: ImpersonationRow[]) {
  const OWNER_ID = "00000000-0000-4000-8000-000000000001";
  const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
  const TARGET_ID = "22222222-2222-4222-8222-222222222222";

  const tokens = initialTokens.map((t) => ({ ...t }));
  const auditLogs: Array<Record<string, unknown>> = [];
  const profileQueries: Array<unknown> = [];
  const authDeletedUsers: string[] = [];
  let failImpersonationUpdate = false;

  const makeJwt = (sub: string, iatOffsetSecs = 0) => {
    const iat = Math.floor(Date.now() / 1000) + iatOffsetSecs;
    const payload = Buffer.from(JSON.stringify({ sub, amr: [{ method: "oauth", timestamp: iat }] })).toString("base64url");
    return `hdr.${payload}.sig`;
  };

  const rolesByUser: Record<string, string[]> = {
    [OWNER_ID]: ["owner"],
    [ADMIN_ID]: ["admin"],
    [TARGET_ID]: ["user"],
  };

  const supabaseAdmin = {
    auth: {
      getUser: async (jwt: string) => {
        const parts = jwt.split(".");
        if (parts.length !== 3) return { data: { user: null }, error: { message: "bad jwt" } };
        const decoded = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
        return {
          data: {
            user: {
              id: decoded.sub,
              email: `${decoded.sub}@example.com`,
              email_confirmed_at: "2026-11-29T00:00:00Z",
              last_sign_in_at: new Date().toISOString(),
            },
          },
          error: null,
        };
      },
      admin: {
        getUserById: async (uid: string) => ({ data: { user: { id: uid, email: `${uid}@example.com` } }, error: null }),
        deleteUser: async (uid: string) => {
          authDeletedUsers.push(uid);
          for (const t of tokens) {
            if (t.target_user_id === uid) t.target_user_id = null;
            if (t.admin_id === uid) t.admin_id = null;
          }
          return { error: null };
        },
      },
    },
    from: (table: string) => {
      const state: {
        op: "select" | "update" | "insert" | "delete";
        eq: Record<string, unknown>;
        gt: Record<string, string>;
        inFilter: Record<string, unknown[]>;
        updateValues?: Record<string, unknown>;
        insertRow?: Record<string, unknown>;
      } = { op: "select", eq: {}, gt: {}, inFilter: {} };

      const execute = async () => {
        if (table === "user_roles" && state.op === "select") {
          const uid = String(state.eq.user_id ?? "");
          const roles = (rolesByUser[uid] ?? []).filter(
            (r) =>
              (!state.eq.role || r === state.eq.role) &&
              (!state.inFilter.role || state.inFilter.role.includes(r))
          );
          return { data: roles.map((role) => ({ role })), error: null };
        }
        if (table === "impersonations" && state.op === "update") {
          if (failImpersonationUpdate) {
            return { data: null, error: { message: "relation impersonations lock timeout" } };
          }
          const matched: ImpersonationRow[] = [];
          for (const row of tokens) {
            if (state.eq.token !== undefined && row.token !== state.eq.token) continue;
            if (state.eq.target_user_id !== undefined && row.target_user_id !== state.eq.target_user_id) continue;
            if (state.eq.admin_id !== undefined && row.admin_id !== state.eq.admin_id) continue;
            if (state.eq.used !== undefined && row.used !== state.eq.used) continue;
            if (state.gt.expires_at !== undefined && !(row.expires_at > state.gt.expires_at)) continue;
            Object.assign(row, state.updateValues);
            matched.push({ ...row });
          }
          return { data: matched, error: null };
        }
        if (table === "suspended_users" && state.op === "select") {
          return { data: null, error: null };
        }
        if (table === "user_profiles" && state.op === "select") {
          profileQueries.push(state.eq.id);
          return { data: { id: state.eq.id, display_name: "Student" }, error: null };
        }
        if (table === "audit_log" && state.op === "insert") {
          auditLogs.push(state.insertRow ?? {});
          return { data: null, error: null };
        }
        return { data: [], error: null };
      };

      const chain: Record<string, any> = {
        select: () => chain,
        update: (vals: Record<string, unknown>) => {
          state.op = "update";
          state.updateValues = vals;
          return chain;
        },
        insert: (row: Record<string, unknown>) => {
          state.op = "insert";
          state.insertRow = row;
          return execute();
        },
        delete: () => {
          state.op = "delete";
          return chain;
        },
        eq: (k: string, v: unknown) => {
          state.eq[k] = v;
          return chain;
        },
        gt: (k: string, v: string) => {
          state.gt[k] = v;
          return chain;
        },
        in: (k: string, v: unknown[]) => {
          state.inFilter[k] = v;
          return chain;
        },
        maybeSingle: () => execute(),
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => execute().then(resolve, reject),
      };
      return chain;
    },
  };

  return {
    OWNER_ID,
    ADMIN_ID,
    TARGET_ID,
    tokens,
    auditLogs,
    profileQueries,
    authDeletedUsers,
    makeJwt,
    setFailImpersonationUpdate: (val: boolean) => {
      failImpersonationUpdate = val;
    },
    supabaseAdmin,
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("Phase 13 Migration 3 SQL Catalog Simulator & Static Structural Checks", () => {
  test("Fresh application adds all 7 FKs, relaxes impersonations NOT NULL, and avoids early return", () => {
    const db = createFreshDb();
    executeMigration3AgainstSimDb(db);

    expect(db.tables["public.impersonations"].columns.admin_id.notNull).toBe(false);
    expect(db.tables["public.impersonations"].columns.target_user_id.notNull).toBe(false);
    expect(db.tables["public.career_history"].columns.user_id.notNull).toBe(true);

    expect(db.tables["public.suspended_users"].fks[0]).toMatchObject({ deleteRule: "n", refTable: "auth.users", refColumn: "id" });
    expect(db.tables["public.site_settings"].fks[0]).toMatchObject({ deleteRule: "n", refTable: "auth.users", refColumn: "id" });
    expect(db.tables["public.analysis_configurations"].fks[0]).toMatchObject({ deleteRule: "n" });
    expect(db.tables["public.analysis_results"].fks[0]).toMatchObject({ deleteRule: "n" });
    expect(db.tables["public.impersonations"].fks).toHaveLength(2);
    expect(db.tables["public.impersonations"].fks.every((f) => f.deleteRule === "n")).toBe(true);
    expect(db.tables["public.career_history"].fks[0]).toMatchObject({
      name: "career_history_user_id_fkey",
      deleteRule: "c",
      refTable: "auth.users",
      refColumn: "id",
    });

    // Simulate auth user deletion after migration: no RESTRICT blocks
    expect(() => simulateAuthUserDelete(db, "22222222-2222-4222-8222-222222222222")).not.toThrow();
    expect(db.tables["public.career_history"].rows).toHaveLength(0);
    expect(db.tables["public.analysis_results"].rows[0].user_id).toBeNull();
    expect(db.tables["public.impersonations"].rows[0].target_user_id).toBeNull();
  });

  test("Second execution is strictly idempotent and skips already-compliant constraints without dropping", () => {
    const db = createFreshDb();
    executeMigration3AgainstSimDb(db);
    const addedFirstRun = db.addedConstraints.length;
    const droppedFirstRun = db.droppedConstraints.length;

    executeMigration3AgainstSimDb(db);
    expect(db.addedConstraints.length).toBe(addedFirstRun);
    expect(db.droppedConstraints.length).toBe(droppedFirstRun);
  });

  test("Already-compliant FKs are skipped in-place; wrong target/action & duplicate blocking FKs are replaced without early return", () => {
    const db = createFreshDb({ withExtraBlockingFk: true, withCompliantFk: true, withWrongTargetFk: true });
    executeMigration3AgainstSimDb(db);

    // Compliant suspended_users & impersonations FKs must NOT be dropped
    expect(db.droppedConstraints).not.toContain("public.suspended_users:suspended_users_suspended_by_fkey");
    expect(db.droppedConstraints).not.toContain("public.impersonations:impersonations_admin_id_fkey");

    // Wrong target FK on site_settings and duplicate RESTRICT FK on career_history MUST be dropped
    expect(db.droppedConstraints).toContain("public.site_settings:site_settings_updated_by_fkey");
    expect(db.droppedConstraints).toContain("public.career_history:z_legacy_restrict_fk");
    expect(db.tables["public.career_history"].fks).toHaveLength(1);
    expect(db.tables["public.career_history"].fks[0].deleteRule).toBe("c");
    expect(db.tables["public.site_settings"].fks[0]).toMatchObject({ refTable: "auth.users", refColumn: "id", deleteRule: "n" });
  });

  test("Existing orphaned rows fail with explicit actionable exception and roll back transaction cleanly", () => {
    const db = createFreshDb({ withOrphans: true });
    expect(() => executeMigration3AgainstSimDb(db)).toThrow(/detected 1 orphaned row\(s\)/i);
    // Atomic rollback: prior modifications from earlier statements in same transaction were reverted
    expect(db.tables["public.impersonations"].columns.admin_id.notNull).toBe(true);
    expect(db.tables["public.career_history"].fks).toHaveLength(0);
  });
});

describe("Phase 13 Impersonation Deletion & Nullable Consumption Hardening", () => {
  const futureIso = () => new Date(Date.now() + 600_000).toISOString();
  const pastIso = () => new Date(Date.now() - 60_000).toISOString();

  test("delete-user invalidates unused tokens for target user AND issued by deleted admin, blocking consume", async () => {
    const sim = createDeletionAndImpersonationDb([
      { id: "1", token: sha256Hex("tok-unused-target"), admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "22222222-2222-4222-8222-222222222222", expires_at: futureIso(), used: false },
      { id: "2", token: sha256Hex("tok-used-target"), admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "22222222-2222-4222-8222-222222222222", expires_at: futureIso(), used: true },
      { id: "3", token: sha256Hex("tok-by-admin"), admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "33333333-3333-4333-8333-333333333333", expires_at: futureIso(), used: false },
    ]);

    const deleteUser = loadEdgeFunction("supabase/functions/delete-user/index.ts", sim.supabaseAdmin);
    const consume = loadEdgeFunction("supabase/functions/consume-impersonation/index.ts", sim.supabaseAdmin);

    // 1. Delete target user with unused + already-used token
    const rTarget = await deleteUser(
      new SimRequest("https://edge.local/delete-user", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ userId: sim.TARGET_ID }),
      })
    );
    expect(rTarget.status).toBe(200);
    expect(sim.tokens[0].used).toBe(true);
    expect(sim.tokens[1].used).toBe(true);

    // Attempting to consume invalidated target token fails
    const rConsumeTarget = await consume(
      new SimRequest("https://edge.local/consume-impersonation", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.ADMIN_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ token: "tok-unused-target" }),
      })
    );
    expect(rConsumeTarget.status).toBe(400);

    // 2. Delete admin with unused token
    const rAdmin = await deleteUser(
      new SimRequest("https://edge.local/delete-user", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ userId: sim.ADMIN_ID }),
      })
    );
    expect(rAdmin.status).toBe(200);
    expect(sim.tokens[2].used).toBe(true);

    // Demoted/deleted admin now fails active admin check (403) before touching token
    const rConsumeAdminTok = await consume(
      new SimRequest("https://edge.local/consume-impersonation", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.ADMIN_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ token: "tok-by-admin" }),
      })
    );
    expect([400, 403]).toContain(rConsumeAdminTok.status);
    expect(sim.profileQueries).toHaveLength(0);
  });

  test("consume-impersonation requires admin auth and rejects null target_user_id, null admin_id, expired, replayed, and invalid tokens", async () => {
    const sim = createDeletionAndImpersonationDb([
      { id: "1", token: sha256Hex("tok-null-target"), admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: null, expires_at: futureIso(), used: false },
      { id: "2", token: sha256Hex("tok-null-admin"), admin_id: null, target_user_id: "22222222-2222-4222-8222-222222222222", expires_at: futureIso(), used: false },
      { id: "3", token: sha256Hex("tok-expired"), admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "22222222-2222-4222-8222-222222222222", expires_at: pastIso(), used: false },
      { id: "4", token: sha256Hex("tok-valid"), admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "22222222-2222-4222-8222-222222222222", expires_at: futureIso(), used: false },
    ]);
    const consume = loadEdgeFunction("supabase/functions/consume-impersonation/index.ts", sim.supabaseAdmin);

    // Unauthenticated caller -> 401
    expect(
      (
        await consume(
          new SimRequest("https://edge.local/consume-impersonation", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: "tok-valid" }),
          })
        )
      ).status
    ).toBe(401);

    // Non-admin caller -> 403
    expect(
      (
        await consume(
          new SimRequest("https://edge.local/consume-impersonation", {
            method: "POST",
            headers: { Authorization: `Bearer ${sim.makeJwt(sim.TARGET_ID)}`, "Content-Type": "application/json" },
            body: JSON.stringify({ token: "tok-valid" }),
          })
        )
      ).status
    ).toBe(403);

    const callConsume = (token: unknown) =>
      consume(
        new SimRequest("https://edge.local/consume-impersonation", {
          method: "POST",
          headers: { Authorization: `Bearer ${sim.makeJwt(sim.ADMIN_ID)}`, "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        })
      );

    expect((await callConsume("tok-null-target")).status).toBe(400);
    expect(sim.tokens[0].used).toBe(true); // dead token neutralized
    expect((await callConsume("tok-null-admin")).status).toBe(400);
    expect((await callConsume("tok-expired")).status).toBe(400);
    expect((await callConsume("tok-nonexistent")).status).toBe(400);
    expect((await callConsume("")).status).toBe(400);
    // Zero user_profiles queries fired for null/expired/invalid tokens
    expect(sim.profileQueries).toHaveLength(0);

    // Wrong admin (owner didn't issue ADMIN_ID's token) -> 400
    expect(
      (
        await consume(
          new SimRequest("https://edge.local/consume-impersonation", {
            method: "POST",
            headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
            body: JSON.stringify({ token: "tok-valid" }),
          })
        )
      ).status
    ).toBe(400);

    // Issuing admin succeeds once and fails replay
    expect((await callConsume("tok-valid")).status).toBe(200);
    expect(sim.profileQueries).toEqual(["22222222-2222-4222-8222-222222222222"]);
    expect((await callConsume("tok-valid")).status).toBe(400);
  });

  test("delete-user and delete-own-account abort with 500 and never delete auth user if token invalidation fails", async () => {
    const sim = createDeletionAndImpersonationDb([
      { id: "1", token: "tok-active", admin_id: "11111111-1111-4111-8111-111111111111", target_user_id: "22222222-2222-4222-8222-222222222222", expires_at: futureIso(), used: false },
    ]);
    sim.setFailImpersonationUpdate(true);

    const deleteUser = loadEdgeFunction("supabase/functions/delete-user/index.ts", sim.supabaseAdmin);
    const deleteOwn = loadEdgeFunction("supabase/functions/delete-own-account/index.ts", sim.supabaseAdmin);

    const r1 = await deleteUser(
      new SimRequest("https://edge.local/delete-user", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ userId: sim.TARGET_ID }),
      })
    );
    expect(r1.status).toBe(500);
    expect(await r1.text()).not.toContain("lock timeout");

    const r2 = await deleteOwn(
      new SimRequest("https://edge.local/delete-own-account", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.TARGET_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmText: "DELETE", confirmationNonce: "nonce-1" }),
      })
    );
    expect(r2.status).toBe(500);
    expect(sim.authDeletedUsers).toHaveLength(0);
  });

  test("delete-user enforces 401 unauthenticated, 403 non-owner, 400 invalid UUID/self-delete, 403 owner target, and 500 auth delete failure without leaking DB errors", async () => {
    const OTHER_OWNER_ID = "00000000-0000-4000-8000-000000000099";
    const sim = createDeletionAndImpersonationDb([]);
    const origGetRoles = sim.supabaseAdmin.from;
    let failAuthDelete = false;

    const customAdmin = {
      ...sim.supabaseAdmin,
      auth: {
        ...sim.supabaseAdmin.auth,
        admin: {
          ...sim.supabaseAdmin.auth.admin,
          deleteUser: async (uid: string) => {
            if (failAuthDelete) return { error: { message: "pg_auth internal FK lock error" } };
            return sim.supabaseAdmin.auth.admin.deleteUser(uid);
          },
        },
      },
      from: (table: string) => {
        if (table === "user_roles") {
          const state: Record<string, unknown> = {};
          const chain: Record<string, any> = {
            select: () => chain,
            eq: (k: string, v: unknown) => {
              state[k] = v;
              return chain;
            },
            then: (res: (v: unknown) => unknown) => {
              const uid = String(state.user_id ?? "");
              const map: Record<string, string[]> = {
                [sim.OWNER_ID]: ["owner"],
                [OTHER_OWNER_ID]: ["owner"],
                [sim.ADMIN_ID]: ["admin"],
                [sim.TARGET_ID]: ["user"],
              };
              const roles = (map[uid] ?? []).filter((r) => !state.role || r === state.role);
              return Promise.resolve({ data: roles.map((role) => ({ role })), error: null }).then(res);
            },
          };
          return chain;
        }
        return origGetRoles(table);
      },
    };

    const deleteUser = loadEdgeFunction("supabase/functions/delete-user/index.ts", customAdmin);

    // 1. Missing Authorization header -> 401
    expect(
      (await deleteUser(new SimRequest("https://edge.local/delete-user", { method: "POST", body: JSON.stringify({ userId: sim.TARGET_ID }) }))).status
    ).toBe(401);

    // 2. Non-owner caller (admin) -> 403
    expect(
      (
        await deleteUser(
          new SimRequest("https://edge.local/delete-user", {
            method: "POST",
            headers: { Authorization: `Bearer ${sim.makeJwt(sim.ADMIN_ID)}`, "Content-Type": "application/json" },
            body: JSON.stringify({ userId: sim.TARGET_ID }),
          })
        )
      ).status
    ).toBe(403);

    // 3. Invalid UUID & missing userId -> 400
    for (const badBody of [{ userId: "not-a-uuid" }, { user_id: sim.TARGET_ID }, {}]) {
      expect(
        (
          await deleteUser(
            new SimRequest("https://edge.local/delete-user", {
              method: "POST",
              headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
              body: JSON.stringify(badBody),
            })
          )
        ).status
      ).toBe(400);
    }

    // 4. Self-deletion -> 400; deleting another owner -> 403
    expect(
      (
        await deleteUser(
          new SimRequest("https://edge.local/delete-user", {
            method: "POST",
            headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
            body: JSON.stringify({ userId: sim.OWNER_ID }),
          })
        )
      ).status
    ).toBe(400);

    expect(
      (
        await deleteUser(
          new SimRequest("https://edge.local/delete-user", {
            method: "POST",
            headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
            body: JSON.stringify({ userId: OTHER_OWNER_ID }),
          })
        )
      ).status
    ).toBe(403);

    // 5. Auth deleteUser DB failure -> 500 without leaking raw internal DB message
    failAuthDelete = true;
    const errRes = await deleteUser(
      new SimRequest("https://edge.local/delete-user", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.OWNER_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ userId: sim.TARGET_ID }),
      })
    );
    expect(errRes.status).toBe(500);
    expect(await errRes.text()).not.toContain("pg_auth internal FK lock error");
  });

  test("create-impersonation validates targetUserId UUID format and admin role", async () => {
    const sim = createDeletionAndImpersonationDb([]);
    const createImp = loadEdgeFunction("supabase/functions/create-impersonation/index.ts", sim.supabaseAdmin);

    const badUuid = await createImp(
      new SimRequest("https://edge.local/create-impersonation", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.ADMIN_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: "invalid-id" }),
      })
    );
    expect(badUuid.status).toBe(400);

    const nonAdmin = await createImp(
      new SimRequest("https://edge.local/create-impersonation", {
        method: "POST",
        headers: { Authorization: `Bearer ${sim.makeJwt(sim.TARGET_ID)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: sim.TARGET_ID }),
      })
    );
    expect(nonAdmin.status).toBe(403);
  });
});
