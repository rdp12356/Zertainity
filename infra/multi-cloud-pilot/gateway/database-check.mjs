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
  assert.equal(await db.link({provider:"firebase",issuer:"issuer",subject,canonicalId:"id"}),true);
  assert.equal(calls[1].sql.includes(subject),false);
  assert.equal(calls[1].args[2],subject);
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
