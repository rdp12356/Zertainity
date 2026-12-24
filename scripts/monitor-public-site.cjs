// Secret-free production probe. Never follows a cross-origin redirect.
const assert = require("node:assert/strict");
const checks = [
  { url: "https://www.zertainity.in/", kind: "html" },
  { url: "https://www.zertainity.in/careers", kind: "html" },
  { url: "https://www.zertainity.in/auth", kind: "private" },
  { url: "https://www.zertainity.in/robots.txt", kind: "robots" },
  { url: "https://admin.zertainity.in/auth", kind: "admin-private" },
];
const allowedOrigin = new Set(["https://www.zertainity.in", "https://admin.zertainity.in"]);

async function verify(check, fetcher = fetch) {
  const url = new URL(check.url);
  assert(allowedOrigin.has(url.origin), "Unapproved monitoring origin");
  const response = await fetcher(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: { "User-Agent": "Zertainity-public-availability-monitor/1.0" },
  });
  // A credential-free runner may be rejected by the protected admin host.
  // Do not bypass security or claim this proves admin availability.
  if (check.kind === "admin-private" && [401, 403].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    return "restricted";
  }
  assert.equal(response.status, 200, "HTTP status " + response.status);
  const type = response.headers.get("content-type") || "";
  if (check.kind === "robots") {
    assert.match(type, /^text\/plain/i, "robots.txt has wrong content type");
  } else {
    assert.match(type, /^text\/html/i, "Unexpected HTML content type");
  }
  // Read only a small public response; never log response or user information.
  const reader = response.body?.getReader();
  assert(reader, "Missing response body");
  const decoder = new TextDecoder();
  let size = 0, body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      assert(size <= 512_000, "Unexpectedly large public response");
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  if (check.kind === "robots") {
    assert(body.includes("Sitemap: https://www.zertainity.in/sitemap.xml"), "Missing sitemap reference");
  } else {
    assert(/<title>[^<]+<\/title>/i.test(body), "Missing HTML title");
    assert(!/<title>Just a moment/i.test(body), "Bot challenge instead of application");
    if (check.kind === "private" || check.kind === "admin-private") {
      assert(/\bnoindex\b/i.test(response.headers.get("x-robots-tag") || ""), "Private route lacks noindex");
    }
  }
}
async function runCheck(check, fetcher = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await verify(check, fetcher); }
    catch (error) { last = error; if (attempt === 0) await pause(1000); }
  }
  throw last;
}
async function main() {
  const outcomes = await Promise.allSettled(checks.map(async check => {
    const start = Date.now();
    const status = await runCheck(check);
    if (status === "restricted") {
      console.warn("UNVERIFIED admin availability: anonymous monitor denied; use an authenticated check.");
      return;
    }
    console.log("PASS", new URL(check.url).hostname + new URL(check.url).pathname, Date.now() - start + "ms");
  }));
  outcomes.forEach((outcome, i) => {
    if (outcome.status === "rejected") {
      console.error("FAIL", checks[i].url, outcome.reason instanceof Error ? outcome.reason.message : "Unknown probe error");
      process.exitCode = 1;
    }
  });
}
if (require.main === module) main().catch(() => { process.exitCode = 1; });
module.exports = { verify, runCheck, checks };
