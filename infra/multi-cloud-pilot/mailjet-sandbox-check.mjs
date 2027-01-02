import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mailjetSandbox} from './mailjet-sandbox.mjs';
const key='fixturekey1234567890',secret='fixturesecret1234567890';
const dns={Data:[{Domain:'zertainity.in',SPFStatus:'OK',DKIMStatus:'OK'}]};
const response={Messages:[{Status:'success',To:[{Email:'router@example.invalid',MessageUUID:'',MessageID:0}],Cc:[],Bcc:[]}]};
test('only a single synthetic sandbox message, fixed sender, no tracking',async()=>{
 let calls=0;
 const result=await mailjetSandbox({key,secret,transport:async(url,opts)=>{
  calls++;assert.equal(opts.redirect,'error');
  if(calls===1){assert.equal(opts.method,'GET');return new Response('{}');}
  if(calls===2){assert.equal(opts.method,'GET');return new Response(JSON.stringify(dns));}
  assert.equal(url,'https://api.mailjet.com/v3.1/send');assert.equal(opts.method,'POST');
  const body=JSON.parse(opts.body);assert.equal(body.SandboxMode,true);assert.equal(body.Messages.length,1);
  assert.deepEqual(body.Messages[0].To,[{Email:'router@example.invalid'}]);
  assert.equal(body.Messages[0].From.Email,'noreply@zertainity.in');
  assert.equal(body.Messages[0].TrackOpens,'disabled');assert.equal(body.Messages[0].TrackClicks,'disabled');
  return new Response(JSON.stringify(response));
 }});
 assert.equal(calls,3);assert.equal(result,'sandbox-validated');
});
test('preflight blocks send on missing DNS or authentication',async()=>{
 for(const bad of [()=>new Response(null,{status:401}),()=>new Response(null,{status:404}),()=>new Response(JSON.stringify({Data:[{Domain:'zertainity.in',SPFStatus:'OK',DKIMStatus:'Error'}]}))]){
  const result=await mailjetSandbox({key,secret,transport:async(url,opts)=>{assert.equal(opts.method,'GET');return bad();}});
  assert.equal(result,'preflight-blocked');
 }
});
test('real receipt, wrong recipient, or malformed acknowledgement fail closed',async()=>{
 for(const item of [{...response.Messages[0],To:[{Email:'router@example.invalid',MessageID:123}]},{...response.Messages[0],To:[{Email:'wrong@example.invalid'}]},null]){
  let calls=0;
  const result=await mailjetSandbox({key,secret,transport:async()=>new Response(JSON.stringify(++calls===1?{}:calls===2?dns:{Messages:[item]}))});
  assert.equal(result,'unexpected-response');
 }
});
