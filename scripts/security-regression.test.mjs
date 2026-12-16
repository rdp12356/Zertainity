import test from "node:test";
import assert from "node:assert/strict";
import { readBoundedJson, RequestBodyError } from "../supabase/functions/_shared/bounded-json.ts";
import { newImpersonationToken, hashImpersonationToken } from "../supabase/functions/_shared/impersonation-token.ts";

const request = (body, headers={}) => new Request("https://example.invalid", {method:"POST",body,headers});
const rejectsStatus = (promise,status) => assert.rejects(promise, e=>e instanceof RequestBodyError && e.status===status);
test("valid JSON",async()=>assert.deepEqual(await readBoundedJson(request('{"ok":true}'),20),{ok:true}));
test("reject malformed and empty JSON",async()=>{
  await rejectsStatus(readBoundedJson(request("{"),10),400);
  await rejectsStatus(readBoundedJson(request(""),10),400);
});
test("reject oversized declared and actual bytes",async()=>{
  await rejectsStatus(readBoundedJson(request("{}",{"content-length":"100"}),10),413);
  await rejectsStatus(readBoundedJson(request('"😀"'),5),413);
});
test("reject invalid length",async()=>rejectsStatus(readBoundedJson(request("{}",{"content-length":"-1"}),10),400));
test("chunked UTF-8 and cancellation at byte cap",async()=>{
  const bytes=new TextEncoder().encode('"😀"');
  let i=0;
  const chunks=new ReadableStream({pull(c){if(i<bytes.length)c.enqueue(bytes.slice(i,i+1));else c.close();i++;}});
  const req=new Request("https://example.invalid",{method:"POST",body:chunks,duplex:"half"});
  assert.equal(await readBoundedJson(req,6),"😀");
  let cancelled=false;
  const big=new ReadableStream({pull(c){c.enqueue(new Uint8Array(8));},cancel(){cancelled=true;}});
  await rejectsStatus(readBoundedJson(new Request("https://example.invalid",{method:"POST",body:big,duplex:"half"}),10),413);
  assert.equal(cancelled,true);
});
test("impersonation tokens are random, formatted and hashed",async()=>{
  const a=newImpersonationToken(),b=newImpersonationToken();
  assert.match(a,/^[a-f0-9]{64}$/);assert.notEqual(a,b);
  assert.match(await hashImpersonationToken(a),/^[a-f0-9]{64}$/);
  assert.notEqual(await hashImpersonationToken(a),a);
  assert.equal(await hashImpersonationToken("abc"),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
