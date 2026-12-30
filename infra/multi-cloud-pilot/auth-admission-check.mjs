import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAuthAdmissionSnapshot,reserveStagingAuth} from './auth-admission.ts';
const now=1_800_000_000_000,providers=['supabase','firebase','workos'];
const fixture=()=>providers.map((provider,i)=>({provider,enabled:true,state:'healthy',observed_at_ms:String(now-1000),quota_at_ms:now-2000,latency_ms:50+i*100,quota_bps:100,used_minute:0,used_day:0,global_minute:0,global_day:0}));
const deps=(data=fixture())=>{const calls=[];return {calls,readSnapshot:async()=>data,reserve:async(...args)=>{calls.push(args);return true},now:()=>now};};
test('monitor displays aggregate pressure and marks unknown, stale and disabled providers',()=>{
 const rows=fixture();rows[0].enabled=false;rows[1].quota_at_ms=now-60_001;rows[2].quota_bps=9000;
 const s=parseAuthAdmissionSnapshot(rows,now);
 assert.deepEqual(s.monitor.map(x=>[x.provider,x.status,x.warning]),[['supabase','disabled','normal'],['firebase','stale','unknown'],['workos','quota-exhausted','90%']]);
 assert.deepEqual(s.enabled,['workos']);assert.equal(s.health.workos.state,'quota-exhausted');
});
test('malformed or inconsistent snapshots fail closed',()=>{
 for(const rows of [null,[],fixture().slice(0,2),[...fixture().slice(0,2),fixture()[0]],fixture().map(r=>({...r,global_minute:1})),fixture().map(r=>({...r,used_day:41})),fixture().map(r=>({...r,enabled:'true'}))])assert.equal(parseAuthAdmissionSnapshot(rows,now),null);
});
test('student and institution enrollment pinned; existing sign-in never enters admission',async()=>{
 const d=deps();
 assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'student-signup'},d),{status:'reserved',provider:'firebase'});
 assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'institution'},d),{status:'reserved',provider:'workos'});
 assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'existing'},d),{status:'unavailable'});
 assert.deepEqual(d.calls,[['firebase','student-signup'],['workos','institution']]);
});
test('no fallback when provider exhausted, stale or reservation rejected',async()=>{
 for(const change of [{quota_bps:9000},{enabled:false},{quota_at_ms:now+1},{observed_at_ms:now-60_001},{state:'down'}]){
  const rows=fixture();Object.assign(rows[1],change);const d=deps(rows);
  assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'student-signup'},d),{status:'unavailable'});assert.deepEqual(d.calls,[]);
 }
 const d=deps();let calls=0;d.reserve=async()=>{calls++;return false;};
 assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'student-signup'},d),{status:'unavailable'});assert.equal(calls,1);
});
test('only explicit linked recovery after provider outage; privileged users never move',async()=>{
 const d=deps(),base={kind:'linked-recovery',context:{kind:'linked-recovery',linkedProviders:providers,privileged:false},failedProvider:'firebase',failure:'provider-unavailable',selectedProvider:'supabase',confirmed:true};
 assert.deepEqual(await reserveStagingAuth(base,d),{status:'reserved',provider:'supabase'});
 for(const bad of [{...base,confirmed:false},{...base,failure:'bad-credentials'},{...base,selectedProvider:'workos'},{...base,context:{...base.context,privileged:true}},{...base,context:{...base.context,linkedProviders:['firebase','workos']}}])assert.deepEqual(await reserveStagingAuth(bad,d),{status:'unavailable'});
 assert.deepEqual(d.calls,[['supabase','linked-recovery']]);
});
test('snapshot cap and independent counter validation reject exhausted provider',async()=>{
 const rows=fixture();Object.assign(rows[1],{used_minute:8,used_day:8});for(const r of rows){r.global_minute=8;r.global_day=8;}
 const d=deps(rows);assert.equal(parseAuthAdmissionSnapshot(rows,now).monitor[1].status,'quota-exhausted');
 assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'student-signup'},d),{status:'unavailable'});
 assert.deepEqual(d.calls,[]);
});
test('unavailable database fails closed without reservation retry',async()=>{
 const d=deps();d.readSnapshot=async()=>{throw Error('offline')};
 assert.deepEqual(await reserveStagingAuth({kind:'public-entry',purpose:'student-signup'},d),{status:'unavailable'});assert.deepEqual(d.calls,[]);
});
