const { test } = require("node:test");
const assert = require("node:assert/strict");
const { verify, runCheck, checks } = require("./monitor-public-site.cjs");
const html = "<html><title>Zertainity</title></html>";
const fake = (body = html, headers = {"content-type":"text/html","x-robots-tag":"noindex"}, status = 200) => async () => new Response(body,{status,headers});
test("accepts a healthy public route and protected route", async () => {
  await verify(checks[0],fake());
  await verify(checks[2],fake());
});
test("rejects wrong status, redirects and bot challenges", async () => {
  await assert.rejects(verify(checks[0],fake(html,{},503)),/503/);
  await assert.rejects(verify(checks[0],fake("",{"location":"https://other.example"},302)),/302/);
  await assert.rejects(verify(checks[0],fake("<title>Just a moment...</title>")),/Bot challenge/);
});
test("rejects missing noindex and fake robots HTML", async () => {
  await assert.rejects(verify(checks[2],fake(html,{"content-type":"text/html"})),/noindex/);
  await assert.rejects(verify(checks[3],fake()),/content type/);
  await verify(checks[3],fake("Sitemap: https://www.zertainity.in/sitemap.xml",{"content-type":"text/plain"}));
});
test("rejects foreign origin and oversized response", async () => {
  await assert.rejects(verify({url:"https://other.example/",kind:"html"},fake()),/Unapproved/);
  await assert.rejects(verify(checks[0],fake("x".repeat(512001))),/large/);
});
test("retries once then recovers or fails", async () => {
  let count=0;
  await runCheck(checks[0],async()=> (++count===1 ? new Response("unavailable",{status:503}) : new Response(html,{headers:{"content-type":"text/html"}})),async()=>{});
  assert.equal(count,2);
  count=0;
  await assert.rejects(runCheck(checks[0],async()=>{count++;return new Response("no",{status:503});},async()=>{}),/503/);
  assert.equal(count,2);
});

test("admin access denial is explicitly unverified, not a public-site success", async () => {
  assert.equal(await verify(checks[4], fake("", {}, 403)), "restricted");
  assert.equal(await verify(checks[4], fake("", {}, 401)), "restricted");
  await assert.rejects(verify(checks[0],fake("", {}, 403)), /403/);
  await assert.rejects(verify(checks[4],fake("", {}, 503)), /503/);
  await assert.rejects(verify(checks[4],fake(html,{"content-type":"text/html"})), /noindex/);
});
