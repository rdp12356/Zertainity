import test from "node:test";
import assert from "node:assert/strict";
import {startChallenge,consumeStoredChallenge} from "./challenge-store.ts";
const now=1_800_000_000_000;
const canonicalId="00000000-0000-4000-8000-000000000201";
const sessionId="00000000-0000-4000-8000-000000000301";
const proof={issuer:"https://ukkqhhwsshbathamszbi.supabase.co/auth/v1",canonicalId,sessionId,authenticatedAtMs:now-1000};
const db=()=>{
  const entries=new Map();
  return {entries,
    create:async(s,b,p,c,i)=>{if(entries.has(s))return false;entries.set(s,{b,provider:p,canonical_id:c,session_id:i,started_at:new Date(now),expires_at:new Date(now+300000),consumed:false});return true;},
    consume:async(s,b)=>{const row=entries.get(s);if(!row||row.b!==b||row.consumed)return [];row.consumed=true;return [row];}
  };
};
test("challenge generation uses independent high-entropy secrets, persists only hashes",async()=>{
 const d=db();const a=await startChallenge(d,proof,"firebase",now);const b=await startChallenge(d,proof,"firebase",now);
 assert.match(a.state,/^[a-f0-9]{64}$/);assert.match(a.browserBinding,/^[a-f0-9]{64}$/);
 assert.notEqual(a.state,a.browserBinding);assert.notEqual(a.state,b.state);
 assert.equal(d.entries.has(a.state),false);assert.equal([...d.entries.values()].some(r=>r.b===a.browserBinding),false);
});
test("wrong browser binding denied; correct binding consumes exactly once",async()=>{
 const d=db();const a=await startChallenge(d,proof,"workos",now);
 assert.equal(await consumeStoredChallenge(d,a.state,"0".repeat(64),now+1000),null);
 const results=await Promise.all([consumeStoredChallenge(d,a.state,a.browserBinding,now+1000),consumeStoredChallenge(d,a.state,a.browserBinding,now+1000)]);
 assert.equal(results.filter(Boolean).length,1);assert.equal(results.find(Boolean).canonicalId,canonicalId);
 assert.equal(await consumeStoredChallenge(d,a.state,a.browserBinding,now+1000),null);
});
test("stale, foreign issuer and invalid proof cannot create a challenge",async()=>{
 const d=db();for(const p of [{...proof,authenticatedAtMs:now-300001},{...proof,issuer:"https://other.invalid"},{...proof,sessionId:"invalid"}]){
  assert.equal(await startChallenge(d,p,"firebase",now),null);
 }assert.equal(d.entries.size,0);
});
test("expired or invalid database responses and database errors fail closed",async()=>{
 const d=db();const a=await startChallenge(d,proof,"firebase",now);
 assert.equal(await consumeStoredChallenge(d,a.state,a.browserBinding,now+300000),null);
 assert.equal(await startChallenge({...d,create:async()=>{throw Error("offline")}},proof,"firebase",now),null);
 assert.equal(await consumeStoredChallenge({...d,consume:async()=>[{provider:"firebase",canonical_id:canonicalId,session_id:sessionId,started_at:"invalid",expires_at:"invalid"}]},a.state,a.browserBinding,now),null);
 assert.equal(await consumeStoredChallenge({...d,consume:async()=>{throw Error("offline")}},a.state,a.browserBinding,now),null);
});
