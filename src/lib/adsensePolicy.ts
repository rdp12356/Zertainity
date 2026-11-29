/**
 * Centralized Google AdSense Route Eligibility & Privacy Policy Guardrails.
 *
 * Ads are permitted ONLY on approved, content-rich public informational routes.
 * Private dashboards, authentication forms, admin consoles, error pages,
 * legal/utility pages, and interactive student assessment/quiz steps are
 * strictly excluded.
 */

export const ADSENSE_ALLOWED_EXACT_PATHS = new Set<string>([
  "/",
  "/about",
  "/platform",
  "/careers",
  "/exams",
  "/compare",
  "/pathways",
  "/methodology",
]);

export const ADSENSE_EXCLUDED_EXACT_PATHS = new Set<string>([
  "/admin",
  "/dashboard",
  "/settings",
  "/auth",
  "/reset-password",
  "/education-level",
  "/grade-selection",
  "/subject-selection",
  "/subject-quiz",
  "/marks-entry",
  "/quiz",
  "/results",
  "/contact",
  "/privacy-policy",
  "/terms-of-service",
  "/disclaimer",
]);

export function normalizePathname(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

export function isAdSenseEligiblePath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  if (ADSENSE_EXCLUDED_EXACT_PATHS.has(normalized)) return false;
  if (normalized.startsWith("/r/") || normalized.startsWith("/admin/")) return false;
  if (ADSENSE_ALLOWED_EXACT_PATHS.has(normalized)) return true;
  if (normalized.startsWith("/careers/") && normalized.length > "/careers/".length) {
    return true;
  }
  return false;
}

export function isPrivateOrAssessmentPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return (
    normalized.startsWith("/admin") ||
    normalized.startsWith("/r/") ||
    normalized === "/dashboard" ||
    normalized === "/settings" ||
    normalized === "/auth" ||
    normalized === "/reset-password" ||
    normalized === "/education-level" ||
    normalized === "/grade-selection" ||
    normalized === "/subject-selection" ||
    normalized === "/subject-quiz" ||
    normalized === "/marks-entry" ||
    normalized === "/quiz" ||
    normalized === "/results"
  );
}
