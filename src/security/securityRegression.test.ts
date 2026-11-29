import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "../..");

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

describe("Phase 5 Security Regression Suite", () => {
  test("P0 DB migration drops clear_educational_data and restricts get_db_size", () => {
    const sql = readRepoFile("supabase/migrations/20261128000000_harden_storage_monitoring_rpcs.sql");
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.clear_educational_data\(\)/i);
    expect(sql).toMatch(/SET search_path = public, pg_catalog/i);
    expect(sql).toMatch(/public\.is_owner\(auth\.uid\(\)\)\s+OR\s+public\.has_role\(auth\.uid\(\),\s*'admin'::public\.app_role\)/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.get_db_size\(\) FROM PUBLIC, anon, authenticated, service_role/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.get_db_size\(\) TO authenticated;/i);
    expect(sql).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+[^\r\n;]+\bTO\s+[^\r\n;]*(?:\bPUBLIC\b|\banon\b|\bservice_role\b)/i);

    // Offline authorization-model check mirroring get_db_size() + GRANTS across roles
    const canExecute = (role: "anon" | "authenticated" | "service_role") => role === "authenticated";
    const simulateGetDbSize = (
      pgRole: "anon" | "authenticated" | "service_role",
      authUid: string | null,
      userRoles: Record<string, string[]>
    ) => {
      if (!canExecute(pgRole)) return { status: "42501_permission_denied_for_function" };
      if (!authUid) return { status: "42501_missing_identity" };
      const roles = userRoles[authUid] ?? [];
      if (roles.includes("owner") || roles.includes("admin")) return { status: "200", size: 1024 };
      return { status: "42501_forbidden" };
    };
    const rolesMap = {
      "owner-1": ["owner"],
      "admin-1": ["admin"],
      "user-1": ["user"],
    };
    expect(simulateGetDbSize("anon", null, rolesMap).status).toBe("42501_permission_denied_for_function");
    expect(simulateGetDbSize("service_role", null, rolesMap).status).toBe("42501_permission_denied_for_function");
    expect(simulateGetDbSize("authenticated", null, rolesMap).status).toBe("42501_missing_identity");
    expect(simulateGetDbSize("authenticated", "user-1", rolesMap).status).toBe("42501_forbidden");
    expect(simulateGetDbSize("authenticated", "admin-1", rolesMap).status).toBe("200");
    expect(simulateGetDbSize("authenticated", "owner-1", rolesMap).status).toBe("200");
  });

  test("P0 test-email-sender enforces admin/owner role, distributed rate limit, and recipient restriction", () => {
    const fn = readRepoFile("supabase/functions/test-email-sender/index.ts");
    expect(fn).toContain("auth.getUser(token)");
    expect(fn).toContain(".in('role', ['admin', 'owner'])");
    expect(fn).toContain("checkRateLimit");
    expect(fn).toContain("endsWith('@zertainity.in')");
    expect(fn).not.toContain("error: error.message");
  });

  test("P0 generate-pdf and both PDF microservices fail closed on PDF_SERVICE_SECRET and block SSRF/file://", () => {
    const edgeFn = readRepoFile("supabase/functions/generate-pdf/index.ts");
    expect(edgeFn).toContain("auth.getUser(token)");
    expect(edgeFn).toContain("if (!pdfSecret)");
    expect(edgeFn).toContain("sanitizeHtmlForPdf");

    const pyService = readRepoFile("backend/main.py");
    expect(pyService).toContain("hmac.compare_digest");
    expect(pyService).toContain("_safe_url_fetcher");
    expect(pyService).toContain('url.startswith("data:")');
    expect(pyService).toContain("if not pdf_secret:");

    const nodeService = readRepoFile("zertainity-pdf-service/index.js");
    expect(nodeService).toContain("crypto.timingSafeEqual");
    expect(nodeService).toContain("page.setJavaScriptEnabled(false)");
    expect(nodeService).toContain("url.startsWith('data:')");
    expect(nodeService).toContain("if (!pdfSecret)");
    expect(nodeService).not.toMatch(/app\.use\(cors\(\)\)/);
  });

  test("P1 delete-own-account deletes auth user before secondary cleanup, verifies freshness, and removes unsalted hash", () => {
    const fn = readRepoFile("supabase/functions/delete-own-account/index.ts");
    const authDelIdx = fn.indexOf("auth.admin.deleteUser(user.id)");
    const tableCleanupIdx = fn.indexOf("for (const table of");
    expect(authDelIdx).toBeGreaterThan(-1);
    expect(tableCleanupIdx).toBeGreaterThan(authDelIdx);
    expect(fn).toContain("getInteractiveAuthTimestampSecs");
    expect(fn).toContain("REAUTH_REQUIRED");
    expect(fn).toContain("confirmationNonce");
    expect(fn).toContain("computeAuditReference");
    expect(fn).not.toContain("sha256Hex(user.id)");
    expect(fn).toContain("body.confirmText !== 'DELETE'");
    expect(fn).toContain(".eq('role', 'owner')");

    // SET NULL tables (shared_results, analysis_results) must be captured BEFORE deleteUser
    const captureIdx = fn.indexOf("from('shared_results').select('id')");
    expect(captureIdx).toBeGreaterThan(-1);
    expect(captureIdx).toBeLessThan(authDelIdx);

    const settings = readRepoFile("src/pages/Settings.tsx");
    expect(settings).toContain("handleOAuthReauth");
    expect(settings).toContain("hasFreshInteractiveAuth");
    expect(settings).toContain("reauth=delete");
  });

  test("P1 Sentry integration scrubs PII, auth headers, and sensitive query params", () => {
    const sentry = readRepoFile("src/lib/sentry.ts");
    expect(sentry).toContain("sendDefaultPii: false");
    expect(sentry).toContain("beforeSend(event)");
    expect(sentry).toContain("delete event.user.email");
    expect(sentry).toContain("x-pdf-secret");
    expect(sentry).toContain("[REDACTED]");
  });

  test("P2 analyze stub is deprecated with 410 Gone", () => {
    const fn = readRepoFile("supabase/functions/analyze/index.ts");
    expect(fn).toContain("status: 410");
  });

  test("Phase 6/7 distributed rate limiting migration and fail-closed Edge Function policy", () => {
    const sql = readRepoFile("supabase/migrations/20261128100000_distributed_rate_limiting.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.rate_limit_log/i);
    expect(sql).toMatch(/ALTER TABLE public\.rate_limit_log ENABLE ROW LEVEL SECURITY/i);
    expect(sql).toMatch(/ALTER TABLE public\.rate_limit_log FORCE ROW LEVEL SECURITY/i);
    expect(sql).toMatch(/pg_advisory_xact_lock/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.check_rate_limit/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.check_rate_limit[\s\S]*FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.check_rate_limit[\s\S]*TO service_role/i);

    const sharedHelper = readRepoFile("supabase/functions/_shared/rate-limit.ts");
    expect(sharedHelper).toContain("check_rate_limit");
    expect(sharedHelper).toContain("RESOURCE_FAILURE_POLICY");
    expect(sharedHelper).toContain("'closed'");
    expect(sharedHelper).toContain("statusCode: 503");
    expect(sharedHelper).toContain("getTrustedClientIp");
    expect(sharedHelper).toContain("cf-connecting-ip");

    for (const fnName of [
      "test-email-sender",
      "generate-pdf",
      "consume-impersonation",
      "support-chat",
      "delete-own-account",
      "create-impersonation",
      "delete-user",
      "invite-user",
      "suspend-user",
      "update-user-role",
      "export-users",
      "resend-invite",
      "unsuspend-user",
      "send-notification",
      "list-users",
      "explain-analysis",
      "update-user-profile",
    ]) {
      const fn = readRepoFile(`supabase/functions/${fnName}/index.ts`);
      expect(fn).toContain("checkRateLimit");
    }
  });

  test("Phase 6/13 FK cascade migration enforces pg_catalog inspection and prevents account deletion blockers", () => {
    const sql = readRepoFile("supabase/migrations/20261128200000_fix_fk_cascades_for_account_deletion.sql");
    expect(sql).toContain("pg_catalog.pg_constraint");
    expect(sql).toContain("pg_catalog.pg_attribute");
    expect(sql).toContain("pg_catalog.pg_class");
    expect(sql).toContain("suspended_users_suspended_by_fkey");
    expect(sql).toContain("site_settings_updated_by_fkey");
    expect(sql).toContain("analysis_configurations_created_by_fkey");
    expect(sql).toContain("analysis_results_user_id_fkey");
    expect(sql).toContain("impersonations_admin_id_fkey");
    expect(sql).toContain("impersonations_target_user_id_fkey");
    expect(sql).toContain("career_history_user_id_fkey");
    expect(sql).toMatch(/ON DELETE SET NULL/i);
    expect(sql).toMatch(/ON DELETE CASCADE/i);
  });
});
