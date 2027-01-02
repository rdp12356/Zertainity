import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mailjetPreflight} from './mailjet-preflight.mjs';
const key='fixturekey1234567890',secret='fixturesecret1234567890';
test('verified read-only fixed endpoints with only allowlisted output',async()=>{
 const requests=[];
 const result=await mailjetPreflight({key,secret,transport:async(url,options)=>{
  requests.push(url);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Basic '+Buffer.from(key+':'+secret).toString('base64'));
  return requests.length===1?new Response('{}'):new Response(JSON.stringify({Data:[{Domain:'zertainity.in',SPFStatus:'OK',DKIMStatus:'OK',OwnerShipToken:'private-fixture'}]}));
 }});
 assert.deepEqual(requests,['https://api.mailjet.com/v3/REST/dns?Limit=1','https://api.mailjet.com/v3/REST/dns/zertainity.in']);
 assert.deepEqual(result,{auth:'verified',domain:'record-found',spf:true,dkim:true});
});
test('missing credentials never call transport',async()=>{
 assert.equal((await mailjetPreflight({key,transport:async()=>assert.fail()})).auth,'missing-or-invalid');
});
test('rejected authentication stops before domain lookup',async()=>{
 let calls=0;const result=await mailjetPreflight({key,secret,transport:async()=>{calls++;return new Response(null,{status:401});}});
 assert.equal(calls,1);assert.equal(result.auth,'rejected');
});
test('missing domain never implies DNS verification',async()=>{
 let calls=0;const result=await mailjetPreflight({key,secret,transport:async()=>++calls===1?new Response('{}'):new Response(null,{status:404})});
 assert.deepEqual(result,{auth:'verified',domain:'not-found',spf:false,dkim:false});
});
test('wrong domain and oversized body fail closed',async()=>{
 for(const body of [JSON.stringify({Data:[{Domain:'other.example',SPFStatus:'OK',DKIMStatus:'OK'}]}),'a'.repeat(17000)]){
  let calls=0;const result=await mailjetPreflight({key,secret,transport:async()=>++calls===1?new Response('{}'):new Response(body)});
  assert.equal(result.spf,false);assert.equal(result.dkim,false);
 }
});
