const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const read = path => readFileSync(path, "utf8");

test("hosting policies block inline script execution", () => {
  for (const path of ["public/_headers", "vercel.json"]) {
    const policy = read(path).match(/script-src [^;]+/)[0];
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|blob:/);
    assert.match(read(path), /object-src 'none'/);
  }
  assert.doesNotMatch(read("index.html"), /<script\s*>|fonts\.googleapis\.com/i);
});

test("OCR WebAssembly permission is scoped to the dedicated same-origin worker", () => {
  const cloud = read("public/_headers");
  assert.match(cloud, /\/ocr-v6\/worker\.min\.js\n  ! Content-Security-Policy\n  Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self';/);
  const policies = JSON.parse(read("vercel.json")).headers.flatMap(rule => rule.headers.filter(header => header.key === "Content-Security-Policy").map(header => ({ source: rule.source, value: header.value })));
  assert.equal(policies.length, 2);
  for (const policy of policies) {
    const actual = policy.value.match(/script-src [^;]+/)[0].split(/\s+/);
    assert.ok(!actual.includes("'unsafe-eval'") && !actual.includes("'unsafe-inline'") && !actual.includes("blob:"));
    assert.equal(actual.includes("'wasm-unsafe-eval'"), policy.source === "/ocr-v6/worker.min.js");
  }
  const site = policies.find(policy => policy.source !== "/ocr-v6/worker.min.js");
  const matcher = new RegExp("^" + site.source + "$");
  assert.ok(matcher.test("/marks-entry"));
  assert.ok(!matcher.test("/ocr-v6/worker.min.js"));
});

test("analytics requires consent and a public landing route", () => {
  for (const [url, consent, expected] of [
    ["https://admin.zertainity.in/", "accepted", 0],
    ["https://www.zertainity.in/settings", "accepted", 0],
    ["https://www.zertainity.in/?code=example", "accepted", 0],
    ["https://www.zertainity.in/", "rejected", 0],
    ["https://www.zertainity.in/careers", "accepted", 2],
  ]) {
    let inserted = 0;
    const appendChild = () => inserted++;
    vm.runInNewContext(read("public/optional-analytics.js"), {
      window: { addEventListener() {} }, location: new URL(url),
      localStorage: { getItem: () => consent }, setTimeout: fn => fn(),
      document: { createElement: () => ({}), head: { appendChild },
        getElementsByTagName: () => [{ parentNode: { insertBefore: appendChild } }] },
    });
    assert.equal(inserted, expected);
  }
});

for (const reason of ["open", "match", "put", "private", "html", "normal"]) {
  test("static asset cache behavior: " + reason, async () => {
    let handler, response, background, written = 0;
    const origin = "https://www.zertainity.in";
    const reply = new Response("asset", { headers: {
      "Cache-Control": reason === "private" ? "private, no-store" : "public",
      "Content-Type": reason === "html" ? "text/html" : "text/javascript",
    } });
    Object.defineProperty(reply, "type", { value: "basic" });
    vm.runInNewContext(read("public/sw.js"), {
      self: { location: { origin }, addEventListener(name, fn) { if (name === "fetch") handler = fn; } },
      caches: { async open() {
        if (reason === "open") throw Error("storage disabled");
        return {
          async match() { if (reason === "match") throw Error("read failed"); },
          async put() { if (reason === "put") throw Error("quota"); written++; },
          async keys() { return []; },
        };
      } },
      URL, fetch: async () => reply,
    });
    const dispatch = request => handler({ request, respondWith(p) { response = p; }, waitUntil(p) { background = p; } });
    const asset = origin + "/assets/index-12345678.js";
    for (const req of [new Request(origin + "/auth"), new Request(asset + "?x=1"),
      new Request(asset, { headers: { Authorization: "example" } }), new Request("https://example.org/assets/index-12345678.js")]) {
      dispatch(req);
      assert.equal(response, undefined);
    }
    dispatch(new Request(asset));
    assert.equal(await response, reply);
    await background;
    assert.equal(written, ["normal", "match"].includes(reason) ? 1 : 0);
  });
}
