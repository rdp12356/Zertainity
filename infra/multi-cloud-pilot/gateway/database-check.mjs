import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.ts";
import {makeDatabase} from "./database.ts";
function fixture(rows) {
  const calls=[];
  const db=makeDatabase(()=>({
    connect:async()=>calls.push("connect"),
    query:async(sql,args)=>{calls.push({sql,args});return {rows};},
    end:async()=>calls.push("end")
  }));
  return {db,calls};
}
test("all requests fail closed",async()=>{
  for(const path of ["/","/workos/callback","/firebase/login","/password","/health"]) {
    const res=await worker.fetch(new Request("https://example.com"+path));
    assert.equal(res.status,404);
    assert.equal(res.headers.get("cache-control"),"no-store");
  }
});
test("link query parameterized and teardown guaranteed",async()=>{
  const {db,calls}=fixture([{ok:true}]);
  const subject="test'--";
  assert.equal(await db.link({provider:"firebase",issuer:"issuer",subject,canonicalId:"id",sessionId:"session"}),true);
  assert.equal(calls[1].sql.includes(subject),false);
  assert.equal(calls[1].args[2],subject);
  assert.deepEqual(calls[1].args.slice(3),["id","session"]);
  assert.equal(calls[2],"end");
});
test("failed connection still closes",async()=>{
  let closed=false;
  const db=makeDatabase(()=>({connect:async()=>{throw Error("offline")},query:async()=>{throw Error("unexpected")},end:async()=>{closed=true;}}));
  await assert.rejects(db.challenges.create("s","b","firebase","c","id"));
  assert.equal(closed,true);
});
test("malformed row rejected",async()=>{
  const {db}=fixture([{provider:"other",canonical_id:"id",session_id:"id"}]);
  assert.deepEqual(await db.challenges.consume("state","binding"),[]);
});
test("probe refuses overprivileged runtime",async()=>{
  const {db}=fixture([{role:"zertainity_auth_gateway",auth_access:true}]);
  assert.equal(await db.probe(),false);
});
test("strict boolean result",async()=>{
  const {db}=fixture([{ok:"true"}]);
  assert.equal(await db.challenges.create("s","b","firebase","c","id"),false);
});

test("multiple consumed rows fail closed",async()=>{
  const row={provider:"firebase",canonical_id:"id",session_id:"id",started_at:"date",expires_at:"date"};
  const {db}=fixture([row,{provider:"other"}]);
  assert.deepEqual(await db.challenges.consume("state","binding"),[]);
});
test("diagnostic requires explicit denial and all function privileges",async()=>{
  const role={role:"zertainity_auth_gateway",auth_access:false,storage_access:false,approval_read:false,direct_link:false,direct_challenge:false,direct_function:false,can_link:true,can_start:true,can_consume:true,can_session:true,legacy_link:false,direct_rate:false,can_rate:true,direct_disconnect:false,direct_reconnect:false,can_disconnect:true};
  for(const [result,expected] of [[[],false],[[{ok:"false"}],false],[[{ok:true}],false],[[{ok:false}],true]]) {
    const db=makeDatabase(()=>({connect:async()=>{},query:async(sql)=>({rows:sql.includes("current_user")?[role]:result}),end:async()=>{}}));
    assert.equal(await db.probe(),expected);
  }
});

test("session lookup is exact and requires an eligible active nonprivileged row",async()=>{
  const timestamp="2026-12-27T05:00:00Z";
  const {db,calls}=fixture([{active:true,privileged:false,created_at:timestamp}]);
  assert.deepEqual(await db.lookupSession("session","user"),{active:true,privileged:false,createdAtMs:Date.parse(timestamp)});
  assert.deepEqual(calls[1].args,["session","user"]);
  for(const rows of [[],[{active:true,privileged:true,created_at:timestamp}],[{active:true,privileged:false,created_at:"bad"}],[{active:"true",privileged:false,created_at:timestamp}]]) {
    assert.equal(await fixture(rows).db.lookupSession("session","user"),null);
  }
});

test("rate reservation uses only fixed parameterized function and strict boolean response",async()=>{const {db,calls}=fixture([{ok:true}]);const key="a".repeat(64);assert.equal(await db.reserveLinkRate("link-start",key),true);assert.deepEqual(calls[1].args,["link-start",key]);assert.ok(!calls[1].sql.includes(key));assert.equal(await fixture([{ok:"true"}]).db.reserveLinkRate("link-start",key),false);});

test("disconnect is a fixed canonical-session function without browser subject",async()=>{const {db,calls}=fixture([{ok:true}]);assert.equal(await db.disconnect("workos","canonical","session"),true);assert.deepEqual(calls[1].args,["workos","canonical","session"]);assert.ok(!calls[1].sql.includes("canonical"));});
