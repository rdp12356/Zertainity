import test from 'node:test';
import assert from 'node:assert/strict';
import {createSecurityOverview,makeSecurityOverviewDatabase,parseOverview} from './security-overview.ts';
const user='00000000-0000-4000-8000-000000008501',session='00000000-0000-4000-8000-000000008511',now=123456789;
const rows=[{provider:'supabase',state:'linked'},{provider:'firebase',state:'approved'},{provider:'workos',state:'not-linked'}];
const proof={issuer:'https://ukkqhhwsshbathamszbi.supabase.co/auth/v1',canonicalId:user,sessionId:session,authenticatedAtMs:now};
test('exact redacted provider states only',()=>{
 assert.deepEqual(parseOverview([...rows].reverse()),rows);
 for(const bad of [[],[...rows,rows[0]],[rows[0],rows[1],rows[1]],[rows[0],rows[1],{...rows[2],subject:'secret'}],[{...rows[0],state:'not-linked'},...rows.slice(1)]])assert.equal(parseOverview(bad),null);
});
test('verified canonical session is the only database input',async()=>{
 let calls=0;const read=createSecurityOverview({now:()=>now,allowRequest:async()=>true,verifyLegacy:async token=>{assert.equal(token,'a.b.c');return proof;},read:async(...args)=>{calls++;assert.deepEqual(args,[user,session]);return rows;}});
 assert.deepEqual(await read('a.b.c'),rows);assert.equal(calls,1);
 assert.equal(await read('not-a-token'),null);assert.equal(calls,1);
});
test('stale, wrong project, future, rate denied and errors fail closed',async()=>{
 for(const p of [null,{...proof,issuer:'https://production.example.invalid'},{...proof,authenticatedAtMs:now-300001},{...proof,authenticatedAtMs:now+1},{...proof,canonicalId:'wrong'}]){
  assert.equal(await createSecurityOverview({now:()=>now,allowRequest:async()=>true,verifyLegacy:async()=>p,read:async()=>assert.fail('unexpected read')})('a.b.c'),null);
 }
 assert.equal(await createSecurityOverview({allowRequest:async()=>false,verifyLegacy:async()=>assert.fail('unexpected verify'),read:async()=>assert.fail('unexpected read')})('a.b.c'),null);
 assert.equal(await createSecurityOverview({now:()=>now,allowRequest:async()=>true,verifyLegacy:async()=>proof,read:async()=>{throw new Error('unavailable');}})('a.b.c'),null);
});
test('dedicated role only, parameterized call, connection closed',async()=>{
 const role={role:'zertainity_auth_settings',direct_links:false,direct_approvals:false,can_disconnect:false,can_read:true};
 for(const actual of [role,{...role,role:'postgres'},{...role,direct_links:true}]){
  let n=0,closed=0;
  const read=makeSecurityOverviewDatabase(()=>({connect:async()=>{},end:async()=>{closed++;},query:async(sql,args)=>{
   n++;if(n===1)return {rows:[actual]};assert.match(sql,/\$1::uuid,\$2::uuid/);assert.deepEqual(args,[user,session]);return {rows};
  }}));
  const result=await read(user,session);
  assert.deepEqual(result,actual===role?rows:null);assert.equal(n,actual===role?2:1);assert.equal(closed,1);
 }
});
