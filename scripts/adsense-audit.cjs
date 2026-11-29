/**
 * Repeatable Google AdSense & Technical SEO Compliance Audit
 *
 * Audits:
 *  - Public routes, private/assessment noindex separation, and AdSense route gating
 *  - sitemap.xml XML structure, HTTPS URLs, and absence of Disallow/noindex routes
 *  - robots.txt crawler access for Mediapartners-Google, AdsBot-Google, AdsBot-Google-Mobile
 *  - public/ads.txt formatting and publisher ID consistency with index.html
 *  - AdUnit placeholder/fake publisher guardrails and visual disclosure label
 *  - Privacy Policy AdSense/cookie/opt-out/student-isolation disclosures
 *  - External official URLs in examsCatalog & career_details (HTTPS & non-empty)
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

const failures = [];
const warnings = [];
const passes = [];

function check(condition, passMsg, failMsg) {
  if (condition) {
    passes.push(passMsg);
  } else {
    failures.push(failMsg);
  }
}

function warnIf(condition, warnMsg, passMsg) {
  if (condition) {
    warnings.push(warnMsg);
  } else if (passMsg) {
    passes.push(passMsg);
  }
}

// 1. ads.txt + index.html meta publisher ID verification
const indexHtml = read("index.html");
const adsTxt = read("public/ads.txt").trim();
const metaMatch = indexHtml.match(/<meta\s+name="google-adsense-account"\s+content="(ca-pub-\d+)"/i);
const adsTxtMatch = adsTxt.match(/^google\.com,\s*(pub-\d+),\s*DIRECT,\s*f08c47fec0942fa0$/m);

check(
  Boolean(metaMatch && adsTxtMatch && metaMatch[1].replace("ca-", "") === adsTxtMatch[1]),
  `ads.txt and index.html google-adsense-account match (${metaMatch ? metaMatch[1] : "none"})`,
  "ads.txt missing, malformed, or mismatched with index.html google-adsense-account meta tag"
);

// 2. robots.txt crawler accessibility & disallow alignment
const robotsTxt = read("public/robots.txt");
check(
  robotsTxt.includes("User-agent: Mediapartners-Google") &&
    robotsTxt.includes("User-agent: AdsBot-Google") &&
    robotsTxt.includes("User-agent: AdsBot-Google-Mobile"),
  "robots.txt permits Mediapartners-Google, AdsBot-Google, and AdsBot-Google-Mobile",
  "robots.txt missing explicit AdSense crawler directives"
);
for (const blocked of ["/admin", "/dashboard", "/settings", "/auth", "/results", "/reset-password"]) {
  check(
    robotsTxt.includes(`Disallow: ${blocked}`),
    `robots.txt disallows private/session route ${blocked}`,
    `robots.txt missing Disallow: ${blocked}`
  );
}

// 3. sitemap.xml validity and exclusion of disallowed/noindex routes
const sitemap = read("public/sitemap.xml");
const locMatches = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
check(locMatches.length >= 110, `sitemap.xml lists ${locMatches.length} public URLs`, "sitemap.xml has fewer URLs than expected");
check(
  locMatches.every((u) => u.startsWith("https://www.zertainity.in/")),
  "All sitemap.xml URLs use canonical HTTPS root https://www.zertainity.in/",
  "One or more sitemap.xml URLs do not match canonical HTTPS root"
);
const disallowedInSitemap = locMatches.filter((u) =>
  [
    "/admin",
    "/dashboard",
    "/settings",
    "/auth",
    "/results",
    "/reset-password",
    "/r/",
    "/quiz",
    "/education-level",
    "/marks-entry",
    "/grade-selection",
    "/subject-selection",
    "/subject-quiz",
  ].some((p) => u.includes(p))
);
check(
  disallowedInSitemap.length === 0,
  "sitemap.xml contains zero Disallow/noindex routes",
  `sitemap.xml improperly lists excluded routes: ${disallowedInSitemap.join(", ")}`
);

// 4. AdUnit and AdSenseLoader gating checks
const adUnitSrc = read("src/components/AdUnit.tsx");
check(
  !adUnitSrc.includes("ca-pub-0000000000000000") && adUnitSrc.includes("Advertisement"),
  "AdUnit omits fallback fake publisher IDs and renders an explicit Advertisement disclosure label",
  "AdUnit missing Advertisement label or contains fake ca-pub-0000000000000000"
);

const policySrc = read("src/lib/adsensePolicy.ts");
for (const excluded of ["/admin", "/dashboard", "/settings", "/auth", "/quiz", "/results", "/marks-entry", "/subject-quiz"]) {
  check(
    policySrc.includes(`"${excluded}"`),
    `adsensePolicy excludes non-ad route ${excluded}`,
    `adsensePolicy missing exclusion for ${excluded}`
  );
}

// Ensure AdUnit is not directly imported on any excluded/interactive/private page
const pageDir = path.join(ROOT, "src/pages");
const excludedPageFiles = [
  "Admin.tsx",
  "Auth.tsx",
  "Dashboard.tsx",
  "EducationLevel.tsx",
  "GradeSelection.tsx",
  "MarksEntry.tsx",
  "Quiz.tsx",
  "ResetPassword.tsx",
  "Results.tsx",
  "Settings.tsx",
  "SharedResult.tsx",
  "SubjectQuiz.tsx",
  "SubjectSelection.tsx",
  "NotFound.tsx",
];
const badAdImports = excludedPageFiles.filter((f) => read(`src/pages/${f}`).includes("AdUnit"));
check(
  badAdImports.length === 0,
  "Zero excluded/private/assessment pages import or render AdUnit",
  `AdUnit imported in excluded pages: ${badAdImports.join(", ")}`
);

// 5. Privacy Policy & Consent Mode disclosures
const privacySrc = read("src/pages/PrivacyPolicy.tsx");
for (const requiredPhrase of [
  "Google AdSense",
  "DoubleClick",
  "adssettings.google.com",
  "aboutads.info",
  "NEVER transmitted to Google AdSense",
  "Consent Management Platform",
]) {
  check(
    privacySrc.includes(requiredPhrase),
    `PrivacyPolicy.tsx discloses "${requiredPhrase}"`,
    `PrivacyPolicy.tsx missing required disclosure: "${requiredPhrase}"`
  );
}

check(
  indexHtml.includes("ad_personalization: 'denied'") && indexHtml.includes("requestNonPersonalizedAds = 1"),
  "index.html enforces privacy-first Consent Mode v2 and non-personalized defaults",
  "index.html missing default Consent Mode v2 or non-personalized ad default"
);

// 6. External links in examsCatalog & career_details
const examsSrc = read("src/data/examsCatalog.ts");
const extExamUrls = [
  ...examsSrc.matchAll(/officialNoticeUrl:\s*"([^"]+)"/g),
  ...examsSrc.matchAll(/applyUrl:\s*"([^"]+)"/g),
].map((m) => m[1]);
const badExamUrls = extExamUrls.filter((u) => !u.startsWith("https://"));
check(
  extExamUrls.length >= 60 && badExamUrls.length === 0,
  `All ${extExamUrls.length} official exam links use HTTPS`,
  `Found non-HTTPS or empty exam links: ${badExamUrls.join(", ")}`
);

const careerDetailsDir = path.join(ROOT, "src/data/career_details");
const detailFiles = fs.readdirSync(careerDetailsDir).filter((f) => f.endsWith(".ts") && f !== "types.ts");
let nonHttpsCareerSources = 0;
let careerSourceUrls = 0;
for (const file of detailFiles) {
  const c = read(`src/data/career_details/${file}`);
  for (const m of c.matchAll(/url:\s*"([^"]+)"/g)) {
    careerSourceUrls++;
    if (!m[1].startsWith("https://")) nonHttpsCareerSources++;
  }
}
check(
  careerSourceUrls >= 150 && nonHttpsCareerSources === 0,
  `All ${careerSourceUrls} authoritative career source links use HTTPS`,
  `Found ${nonHttpsCareerSources} non-HTTPS career source URL(s)`
);

// 7. vercel.json headers check for AdSense + CMP
const vercelJson = read("vercel.json");
check(
  vercelJson.includes("fundingchoicesmessages.google.com") &&
    vercelJson.includes("pagead2.googlesyndication.com") &&
    vercelJson.includes("Strict-Transport-Security"),
  "vercel.json allows AdSense + Google CMP origins with HSTS enforcement",
  "vercel.json missing AdSense/CMP CSP allowlist or HSTS header"
);

// Warn if VITE_ADSENSE_CLIENT_ID is not present in local .env (expected for local dev, required for prod Vercel env)
const envExists = fs.existsSync(path.join(ROOT, ".env"));
const envTxt = envExists ? read(".env") : "";
warnIf(
  !envTxt.includes("VITE_ADSENSE_CLIENT_ID="),
  "Local .env does not define VITE_ADSENSE_CLIENT_ID (ensure set in Vercel production env before review)",
  "Local .env defines VITE_ADSENSE_CLIENT_ID"
);

console.log("\n======================================================");
console.log("  ZERTAINITY — ADSENSE COMPLIANCE AUDIT REPORT");
console.log("======================================================");
console.log(`PASS: ${passes.length} | WARNING: ${warnings.length} | FAIL: ${failures.length}\n`);
for (const p of passes) console.log(`  [PASS] ${p}`);
for (const w of warnings) console.log(`  [WARN] ${w}`);
for (const f of failures) console.error(`  [FAIL] ${f}`);

if (failures.length > 0) {
  console.error("\n❌ AdSense Compliance Audit FAILED.\n");
  process.exit(1);
}
console.log("\n✅ AdSense Compliance Audit PASSED.\n");
