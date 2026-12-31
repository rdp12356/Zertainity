import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mailtrapPreflight} from './mailtrap-preflight.mjs';
const key='fixture-token-not-secret';
test('reads only exact account and domain; no response data leaks',async()=>{
 const requests=[];
 const result=await mailtrapPreflight({key,transport:async(url,opts)=>{
  requests.push(url);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+key);
  return new Response(JSON.stringify(requests.length===1?[{id:123,name:'Zertainity Support'},{id:456,name:'Unrelated'}]:requests.length===2?[{id:789,domain_name:'zertainity.in'}]:{domain_name:'zertainity.in',dns_verified:true,compliance_status:'approved',private:'fixture-private'}));
 }});
 assert.deepEqual(requests,['https://mailtrap.io/api/accounts','https://mailtrap.io/api/accounts/123/sending_domains','https://mailtrap.io/api/accounts/123/sending_domains/789']);
 assert.deepEqual(result,{auth:'verified',account:'matched',domain:'record-found',dns:true,compliance:'approved'});
});
test('missing token and restricted scope stop early',async()=>{
 assert.equal((await mailtrapPreflight({transport:async()=>assert.fail()})).auth,'missing-or-invalid');
 assert.equal((await mailtrapPreflight({key,transport:async()=>new Response(null,{status:403})})).auth,'rejected-or-scope-restricted');
});
test('unrelated or ambiguous accounts do not trigger domain requests',async()=>{
 for(const accounts of [[{id:123,name:'Other'}],[{id:123,name:'Zertainity Support'},{id:456,name:'Zertainity Support'}],[{id:'../invalid',name:'Zertainity Support'}]]){
  let calls=0;const result=await mailtrapPreflight({key,transport:async()=>{calls++;return new Response(JSON.stringify(accounts));}});
  assert.equal(calls,1);assert.equal(result.account,'not-unique');
 }
});
test('unknown domain or unsupported compliance remains fail closed',async()=>{
 let calls=0;const result=await mailtrapPreflight({key,transport:async()=>new Response(JSON.stringify(++calls===1?[{id:123,name:'Zertainity Support'}]:calls===2?[{id:789,domain_name:'zertainity.in'}]:{domain_name:'zertainity.in',dns_verified:false,compliance_status:'private-string'}))});
 assert.equal(result.dns,false);assert.equal(result.compliance,'unknown');
});

test('scope-restricted domain list is distinguishable without broadening access',async()=>{
 let calls=0;const result=await mailtrapPreflight({key,transport:async()=>++calls===1?new Response(JSON.stringify([{id:123,name:'Zertainity Support'}])):new Response(null,{status:403})});
 assert.equal(result.domain,'list-scope-restricted');assert.equal(calls,2);
});

test('bounded recognized domain-list envelope still requires exact domain',async()=>{
 for(const field of ['sending_domains','domains','data']){
  let calls=0;const result=await mailtrapPreflight({key,transport:async()=>new Response(JSON.stringify(++calls===1?[{id:123,name:'Zertainity Support'}]:calls===2?{[field]:[{id:789,domain_name:'zertainity.in'}]}:{id:789,domain_name:'zertainity.in',dns_verified:true,compliance_status:'compliant'}))});
  assert.equal(result.dns,true);assert.equal(result.compliance,'compliant');
 }
});
