import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAuthAdmissionDatabase} from './auth-admission-db.ts';
function fixture(role,override={}){
 const calls=[];let closed=0;const connect=()=>({connect:async()=>{},query:async(sql,args)=>{
  calls.push([sql,args]);if(calls.length%2===1)return {rows:[{role,auth_access:false,storage_access:false,policy_write:false,direct_health:false,direct_count:false,can_publish:role==='zertainity_auth_probe',can_reserve:role==='zertainity_auth_admission',can_read:role!=='zertainity_auth_probe',...override}]};
  return {rows:[{ok:true}]};
 },end:async()=>{closed++;}});
 return {calls,connect,closed:()=>closed};
}
test('admission uses only fixed parameterized functions and checks role before use',async()=>{
 const f=fixture('zertainity_auth_admission'),db=makeAuthAdmissionDatabase(f.connect,'zertainity_auth_admission');
 assert.equal(await db.reserve('firebase','student-signup'),true);assert.match(f.calls[1][0],/\$1::text,\$2::text/);assert.deepEqual(f.calls[1][1],['firebase','student-signup']);assert.equal(f.closed(),1);
 assert.equal(await db.reserve('unsafe','student-signup'),false);assert.equal(f.calls.length,2);
});
test('privileged or wrong role connection refused and closed',async()=>{
 for(const o of [{role:'postgres'},{policy_write:true},{direct_health:true},{can_publish:true},{storage_access:true}]){
  const f=fixture('zertainity_auth_admission',o),db=makeAuthAdmissionDatabase(f.connect,'zertainity_auth_admission');
  assert.equal(await db.reserve('firebase','student-signup'),false);assert.equal(f.calls.length,1);assert.equal(f.closed(),1);
 }
});
test('probe and monitor roles are separate; only probe writes bounded observation',async()=>{
 const p=fixture('zertainity_auth_probe'),probe=makeAuthAdmissionDatabase(p.connect,'zertainity_auth_probe');
 const sample={provider:'firebase',state:'healthy',observedAtMs:1_800_000_000_000,quotaAtMs:1_800_000_000_000,latencyMs:10,quotaBps:50};
 assert.equal(await probe.publish(sample),true);assert.deepEqual(p.calls[1][1].slice(-2),['10','50']);
 assert.equal(await probe.reserve('firebase','student-signup'),false);assert.equal(await probe.readSnapshot(),null);assert.equal(await probe.publish({...sample,quotaBps:10001}),false);
 const m=fixture('zertainity_auth_monitor'),monitor=makeAuthAdmissionDatabase(m.connect,'zertainity_auth_monitor');
 assert.deepEqual(await monitor.readSnapshot(),[{ok:true}]);assert.equal(await monitor.reserve('firebase','student-signup'),false);assert.equal(await monitor.publish(sample),false);
 assert.equal(m.calls.length,2);
});
