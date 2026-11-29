import fs from "fs";
import path from "path";
import vm from "vm";

const ROOT = path.resolve(__dirname, "../..");

/**
 * Loads `supabase/functions/_shared/rate-limit.ts` into a controlled JS sandbox
 * by stripping TS type annotations / ESM URL import so we execute the REAL
 * implementation (not a reimplementation) against simulated PostgreSQL RPCs.
 */
function loadRateLimitModule() {
  const src = fs.readFileSync(
    path.join(ROOT, "supabase/functions/_shared/rate-limit.ts"),
    "utf8"
  );

  // Strip the Deno URL import and TS-only syntax cleanly via TypeScript transpileModule
  const ts = require("typescript");
  const stripped = src.replace(
    /import\s+\{\s*SupabaseClient\s*\}\s+from\s+['"][^'"]+['"];\s*/,
    ""
  );
  const transpiled = ts.transpileModule(stripped, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const moduleObj = { exports: {} as Record<string, any> };
  const context = vm.createContext({
    module: moduleObj,
    exports: moduleObj.exports,
    console: { ...console, error: jest.fn(), warn: jest.fn() },
    Date,
    Map,
  });
  vm.runInContext(transpiled, context);
  return moduleObj.exports as {
    RESOURCE_FAILURE_POLICY: Record<string, "closed" | "emergency_fallback">;
    getTrustedClientIp: (req: { headers: { get: (name: string) => string | null } }) => string;
    checkRateLimit: (
      supabaseAdmin: { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> },
      key: string,
      resource: string,
      maxRequests: number,
      windowSecs: number
    ) => Promise<{ allowed: boolean; statusCode: 200 | 429 | 503; error?: string; mode: string }>;
  };
}

/**
 * Simulates the atomic PostgreSQL `check_rate_limit` + `cleanup_rate_limit_log`
 * semantics (`pg_advisory_xact_lock`, count-before-insert, sliding window).
 */
function createAtomicPostgresRateDb() {
  let nowMs = 1_700_000_000_000;
  const rows: Array<{ key: string; resource: string; createdAtMs: number }> = [];
  let outage = false;

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    if (outage) {
      return { data: null, error: { message: "connection refused (simulated DB outage)" } };
    }
    if (fn === "check_rate_limit") {
      const key = String(args._key);
      const resource = String(args._resource);
      const maxRequests = Number(args._max_requests);
      const windowSecs = Number(args._window_secs);
      const cutoff = nowMs - windowSecs * 1000;
      const count = rows.filter(
        (r) => r.resource === resource && r.key === key && r.createdAtMs >= cutoff
      ).length;
      if (count >= maxRequests) {
        return { data: false, error: null };
      }
      rows.push({ key, resource, createdAtMs: nowMs });
      return { data: true, error: null };
    }
    return { data: null, error: { message: "unknown rpc" } };
  };

  return {
    rpc,
    setOutage: (down: boolean) => { outage = down; },
    advanceTimeMs: (ms: number) => { nowMs += ms; },
    cleanup: (maxAgeSecs = 3600) => {
      const cutoff = nowMs - maxAgeSecs * 1000;
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i].createdAtMs < cutoff) rows.splice(i, 1);
      }
      return before - rows.length;
    },
    rowCount: () => rows.length,
  };
}

describe("Phase 7 Distributed Rate-Limiting Abuse & Concurrency Tests", () => {
  test("100 simultaneous requests for one user strictly enforce maxRequests without bloat", async () => {
    const mod = loadRateLimitModule();
    const db = createAtomicPostgresRateDb();

    const results = await Promise.all(
      Array.from({ length: 100 }, () =>
        mod.checkRateLimit(db, "user-attacker-1", "generate-pdf", 15, 300)
      )
    );

    const allowed = results.filter((r) => r.allowed);
    const blocked = results.filter((r) => !r.allowed);
    expect(allowed).toHaveLength(15);
    expect(blocked).toHaveLength(85);
    expect(blocked.every((r) => r.statusCode === 429 && r.mode === "distributed")).toBe(true);
    // Count-before-insert ensures denied requests do not bloat rate_limit_log
    expect(db.rowCount()).toBe(15);
  });

  test("Multi-user isolation: exhausting user-A does not block user-B", async () => {
    const mod = loadRateLimitModule();
    const db = createAtomicPostgresRateDb();

    for (let i = 0; i < 5; i++) {
      await mod.checkRateLimit(db, "user-A", "test-email-sender", 3, 600);
    }
    const aBlocked = await mod.checkRateLimit(db, "user-A", "test-email-sender", 3, 600);
    const bAllowed = await mod.checkRateLimit(db, "user-B", "test-email-sender", 3, 600);

    expect(aBlocked.allowed).toBe(false);
    expect(aBlocked.statusCode).toBe(429);
    expect(bAllowed.allowed).toBe(true);
    expect(bAllowed.statusCode).toBe(200);
  });

  test("Sliding window expiration and cleanup_rate_limit_log purge expired records", async () => {
    const mod = loadRateLimitModule();
    const db = createAtomicPostgresRateDb();

    for (let i = 0; i < 3; i++) {
      const r = await mod.checkRateLimit(db, "admin-1", "test-email-sender", 3, 600);
      expect(r.allowed).toBe(true);
    }
    expect((await mod.checkRateLimit(db, "admin-1", "test-email-sender", 3, 600)).allowed).toBe(false);

    // Advance past 600s window
    db.advanceTimeMs(601_000);
    expect((await mod.checkRateLimit(db, "admin-1", "test-email-sender", 3, 600)).allowed).toBe(true);

    // Advance past 3600s retention and run cleanup
    db.advanceTimeMs(4_000_000);
    const purged = db.cleanup(3600);
    expect(purged).toBe(4);
    expect(db.rowCount()).toBe(0);
  });

  test("Sensitive operations FAIL CLOSED (503) on DB outage while support-chat uses emergency fallback", async () => {
    const mod = loadRateLimitModule();
    const db = createAtomicPostgresRateDb();
    db.setOutage(true);

    for (const sensitive of [
      "test-email-sender",
      "generate-pdf",
      "delete-own-account",
      "consume-impersonation",
      "create-impersonation",
      "delete-user",
      "update-user-profile",
      "unknown-new-endpoint",
    ]) {
      const res = await mod.checkRateLimit(db, "user-1", sensitive, 5, 300);
      expect(res.allowed).toBe(false);
      expect(res.statusCode).toBe(503);
      expect(res.mode).toBe("fail_closed");
    }

    // support-chat and explain-analysis degrade gracefully to bounded per-isolate emergency fallback
    const firstChat = await mod.checkRateLimit(db, "203.0.113.5", "support-chat", 2, 60);
    const secondChat = await mod.checkRateLimit(db, "203.0.113.5", "support-chat", 2, 60);
    const thirdChat = await mod.checkRateLimit(db, "203.0.113.5", "support-chat", 2, 60);
    expect(firstChat).toMatchObject({ allowed: true, statusCode: 200, mode: "emergency_fallback" });
    expect(secondChat).toMatchObject({ allowed: true, statusCode: 200, mode: "emergency_fallback" });
    expect(thirdChat).toMatchObject({ allowed: false, statusCode: 429, mode: "emergency_fallback" });

    const explainAllowed = await mod.checkRateLimit(db, "203.0.113.6", "explain-analysis", 1, 60);
    const explainBlocked = await mod.checkRateLimit(db, "203.0.113.6", "explain-analysis", 1, 60);
    expect(explainAllowed).toMatchObject({ allowed: true, statusCode: 200, mode: "emergency_fallback" });
    expect(explainBlocked).toMatchObject({ allowed: false, statusCode: 429, mode: "emergency_fallback" });
  });

  test("Spoofed leftmost X-Forwarded-For headers cannot bypass IP extraction", () => {
    const mod = loadRateLimitModule();
    const mkReq = (hdrs: Record<string, string>) => ({
      headers: {
        get: (name: string) => hdrs[name.toLowerCase()] ?? null,
      },
    });

    // Attacker spoofs leftmost XFF, but immediate proxy appends real IP at rightmost
    const ip1 = mod.getTrustedClientIp(
      mkReq({ "x-forwarded-for": "1.2.3.4, 198.51.100.77" })
    );
    const ip2 = mod.getTrustedClientIp(
      mkReq({ "x-forwarded-for": "9.9.9.9, 198.51.100.77" })
    );
    expect(ip1).toBe("198.51.100.77");
    expect(ip2).toBe("198.51.100.77");

    // Cloudflare cf-connecting-ip takes authoritative precedence over forged XFF
    const cfIp = mod.getTrustedClientIp(
      mkReq({
        "cf-connecting-ip": "203.0.113.42",
        "x-forwarded-for": "8.8.8.8, 10.0.0.1",
      })
    );
    expect(cfIp).toBe("203.0.113.42");

    // Malicious header injection strings are rejected
    expect(mod.getTrustedClientIp(mkReq({ "x-real-ip": "not an ip; drop table" }))).toBe("unknown");
  });

  test("Account deletion FK migration covers all auth.users references cleanly without RESTRICT blockers", () => {
    const sql = fs.readFileSync(
      path.join(ROOT, "supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql"),
      "utf8"
    );
    expect(sql).toContain("pg_catalog.pg_constraint");
    expect(sql).toMatch(/ensure_auth_users_fk\('public',\s*'impersonations',\s*'admin_id',\s*'impersonations_admin_id_fkey',\s*'n'::"char",\s*true\)/);
    expect(sql).toMatch(/ensure_auth_users_fk\('public',\s*'impersonations',\s*'target_user_id',\s*'impersonations_target_user_id_fkey',\s*'n'::"char",\s*true\)/);
    expect(sql).toMatch(/ensure_auth_users_fk\('public',\s*'career_history',\s*'user_id',\s*'career_history_user_id_fkey',\s*'c'::"char",\s*false\)/);
  });
});
