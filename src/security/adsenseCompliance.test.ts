import fs from "fs";
import path from "path";
import { isAdSenseEligiblePath, isPrivateOrAssessmentPath } from "@/lib/adsensePolicy";

const ROOT = path.resolve(__dirname, "../..");

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

describe("Google AdSense Compliance & Privacy Regression Suite", () => {
  test("AdSense route eligibility permits only approved public content routes and blocks all private/assessment routes", () => {
    const allowed = [
      "/",
      "/about",
      "/platform",
      "/careers",
      "/careers/software-engineer",
      "/exams",
      "/compare",
      "/pathways",
      "/methodology",
    ];
    for (const p of allowed) {
      expect(isAdSenseEligiblePath(p)).toBe(true);
    }

    const excluded = [
      "/admin",
      "/admin/users",
      "/dashboard",
      "/settings",
      "/auth",
      "/reset-password",
      "/r/abc-123",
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
      "/non-existent-404-page",
    ];
    for (const p of excluded) {
      expect(isAdSenseEligiblePath(p)).toBe(false);
    }

    expect(isPrivateOrAssessmentPath("/quiz")).toBe(true);
    expect(isPrivateOrAssessmentPath("/dashboard")).toBe(true);
    expect(isPrivateOrAssessmentPath("/careers/software-engineer")).toBe(false);
  });

  test("AdUnit never emits fake ca-pub-0000000000000000 and marks ads clearly", () => {
    const src = readRepoFile("src/components/AdUnit.tsx");
    expect(src).not.toContain("ca-pub-0000000000000000");
    expect(src).toContain("VALID_CLIENT_RE");
    expect(src).toContain("Advertisement");
    expect(src).toContain("minHeight:");
  });

  test("Privacy Policy covers Google AdSense cookies, opt-outs, regional CMP, and student data isolation", () => {
    const privacy = readRepoFile("src/pages/PrivacyPolicy.tsx");
    expect(privacy).toContain("Google AdSense");
    expect(privacy).toContain("DoubleClick");
    expect(privacy).toContain("https://adssettings.google.com");
    expect(privacy).toContain("https://optout.aboutads.info");
    expect(privacy).toContain("NEVER transmitted to Google AdSense");
    expect(privacy).toContain("Consent Management Platform");
  });

  test("Private and student-specific pages enforce noindex metadata", () => {
    for (const file of [
      "src/pages/Admin.tsx",
      "src/pages/Auth.tsx",
      "src/pages/Dashboard.tsx",
      "src/pages/MarksEntry.tsx",
      "src/pages/NotFound.tsx",
      "src/pages/ResetPassword.tsx",
      "src/pages/Results.tsx",
      "src/pages/Settings.tsx",
      "src/pages/SharedResult.tsx",
      "src/pages/SubjectQuiz.tsx",
    ]) {
      const content = readRepoFile(file);
      expect(content).toMatch(/noindex/);
    }
  });

  test("ads.txt matches index.html google-adsense-account without synthetic publisher IDs", () => {
    const html = readRepoFile("index.html");
    const adsTxt = readRepoFile("public/ads.txt").trim();
    const meta = html.match(/<meta\s+name="google-adsense-account"\s+content="(ca-pub-\d+)"/i);
    expect(meta).not.toBeNull();
    expect(adsTxt).toContain(meta![1].replace("ca-", ""));
    expect(html).toContain("ad_personalization: 'denied'");
    expect(html).toContain("requestNonPersonalizedAds = 1");
  });

  test("robots.txt permits AdSense crawlers and sitemap.xml excludes private routes", () => {
    const robots = readRepoFile("public/robots.txt");
    expect(robots).toContain("User-agent: Mediapartners-Google");
    expect(robots).toContain("User-agent: AdsBot-Google");
    expect(robots).toContain("User-agent: AdsBot-Google-Mobile");

    const sitemap = readRepoFile("public/sitemap.xml");
    expect(sitemap).not.toContain("/results</loc>");
    expect(sitemap).not.toContain("/admin</loc>");
    expect(sitemap).not.toContain("/dashboard</loc>");
  });
});
