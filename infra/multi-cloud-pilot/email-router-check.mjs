import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PROVIDERS,validateEmail,messageDigest,buildProviderRequest,sendPrepared} from './email-providers.mjs';
import {routeEmail,createEmailRouterStore} from './email-router.mjs';
const fixture={jobId:'00000000-0000-4000-8000-000000002800',to:'router@example.invalid',kind:'transactional',subject:'[TEST] Zertainity',text:'Synthetic fixture only',html:'<p>Synthetic fixture only</p>'};
const key={key:'fixture-not-a-secret',secret:'fixture-not-a-secret',domain:'zertainity.in',region:'us',template:'fixturetemplateid1234',appId:'00000000-0000-4000-8000-000000002899'};
const responses={
 sendpulse:{result:true,id:'receipt'},brevo:{messageId:'receipt'},mailjet:{Messages:[{Status:'success',To:[{MessageUUID:'receipt'}]}]},mailtrap:{success:true,message_ids:['receipt']},resend:{id:'receipt'},mailgun:{id:'receipt'},smtp2go:{data:{succeeded:1,failed:0,email_id:'receipt'}},plunk:{success:true,data:{emails:[{email:'receipt',status:'queued'}]}},postmark:{ErrorCode:0,MessageID:'receipt'},elasticemail:{state:'Pending',data:{TransactionId:'receipt'}},loops:{success:true,emailId:'receipt'},onesignal:{id:'receipt'}};
const hosts=['api.sendpulse.com','api.brevo.com','api.mailjet.com','send.api.mailtrap.io','api.resend.com','api.mailgun.net','api.smtp2go.com','next-api.useplunk.com','api.mailersend.com','api.postmarkapp.com','api.elasticemail.com','app.loops.so','api.onesignal.com'];
const success=p=>p==='mailersend'?new Response(null,{status:202,headers:{'x-message-id':'receipt'}}):new Response(JSON.stringify(responses[p]),{status:200});
for(const [i,p] of PROVIDERS.entries())test(p.id+' request and acknowledgement fixture',async()=>{
 const m=validateEmail(p.newsletterOnly?{...fixture,kind:'newsletter'}:fixture),req=buildProviderRequest(p.id,m,key);
 assert.equal(new URL(req.url).hostname,hosts[i]);assert.equal(new URL(req.url).protocol,'https:');
 const body=req.body instanceof FormData?JSON.stringify(Object.fromEntries(req.body)):req.body;
 assert.match(body,/router@example\.invalid/);assert.match(body,p.newsletterOnly?/newsletter@zertainity\.in/:/noreply@zertainity\.in/);
 assert.deepEqual(await sendPrepared(p.id,req,async(url,opts)=>{assert.equal(url,req.url);assert.equal(opts.redirect,'manual');assert.equal(opts.method,'POST');return success(p.id);}),{status:'accepted',receipt:'receipt'});
});
test('catalog matches SQL caps and default disabled',()=>{
 const sql=readFileSync(new URL('./staging-email-router.sql',import.meta.url),'utf8');
 for(const p of PROVIDERS)assert.ok(sql.includes("('"+p.id+"',"+p.hour+','+p.day+','+p.month+','+p.newsletter+','+p.hour+','+p.day+','+p.month+')'));
 assert.equal(PROVIDERS.reduce((n,p)=>n+p.month,0),56600);
 assert.match(sql,/enabled boolean not null default false/);
});
test('newsletter only dedicated streams with fixture unsubscribe',()=>{
 const m=validateEmail({...fixture,kind:'newsletter'});
 for(const p of PROVIDERS){const req=buildProviderRequest(p.id,m,key);assert.equal(!!req,p.newsletter);if(req){assert.match(req.body,/newsletter@zertainity\.in/);assert.match(req.body,p.id==='onesignal'?/\[unsubscribe_url\]/:/List-Unsubscribe/);assert.match(req.body,/example\.invalid\/unsubscribe/);}}
 assert.match(buildProviderRequest('mailtrap',m,key).url,/bulk\.api/);
 assert.equal(JSON.parse(buildProviderRequest('postmark',m,key).body).MessageStream,'broadcast');
});
test('invalid emails, subject, mode, credential and host refused',async()=>{
 for(const input of [{...fixture,to:'real@example.com'},{...fixture,to:['router@example.invalid']},{...fixture,subject:'[TEST] Zertainity\r\nBcc: x'},{...fixture,text:'real content'}])assert.equal(validateEmail(input),null);
 assert.equal(await routeEmail(fixture,{}),'denied');
 assert.equal(buildProviderRequest('mailgun',validateEmail(fixture),{...key,domain:'evil.example'}),null);
 assert.equal(buildProviderRequest('resend',validateEmail(fixture),{key:'fake\r\nvalue'}),null);
});
test('digest binds exact content and recipient',async()=>{
 assert.notEqual(await messageDigest(validateEmail(fixture)),await messageDigest(validateEmail({...fixture,to:'other@example.invalid'})));
});
function harness({decisions={},outcomes={},finish=true,secret=true}={}){
 const calls=[],sent=[],finished=[];
 const options={mode:'isolated-fixture-only',readSecret:async()=>secret?key:null,store:{
  reserve:async(job,digest,p,lease)=>{calls.push(p);assert.match(digest,/^[a-f0-9]{64}$/);return decisions[p]??'reserved';},
  finish:async(job,p,lease,status,receipt)=>{finished.push({p,status,receipt});return finish;}
 },transport:async(url)=>{const p=PROVIDERS.find((v,i)=>new URL(url).hostname===hosts[i]||v.id==='mailtrap'&&url.includes('bulk.api.mailtrap'));sent.push(p.id);const response=outcomes[p.id];if(response==='throw')throw Error('secret should not leak');return response??success(p.id);}};
 return {options,calls,sent,finished};
}
test('quota skips and 401 advances with reservation and hashed receipt',async()=>{
 const h=harness({decisions:{sendpulse:'unavailable'},outcomes:{brevo:new Response(null,{status:401})}});
 assert.equal(await routeEmail(fixture,h.options),'accepted');assert.deepEqual(h.calls,['sendpulse','brevo','mailjet']);assert.deepEqual(h.sent,['brevo','mailjet']);assert.equal(h.finished[0].status,'rejected');assert.match(h.finished[1].receipt,/^[a-f0-9]{64}$/);
});
for(const [label,outcome] of [['429',new Response(null,{status:429})],['403',new Response(null,{status:403})],['500',new Response(null,{status:500})],['redirect',new Response(null,{status:302})],['malformed',new Response('not json')],['throw','throw'],['missing receipt',new Response('{}')]])test('ambiguous '+label+' never retries',async()=>{
 const h=harness({outcomes:{sendpulse:outcome}});assert.equal(await routeEmail(fixture,h.options),'uncertain');assert.deepEqual(h.sent,['sendpulse']);assert.equal(h.finished[0].status,'unknown');
});
test('failed commit after acknowledgement never retries',async()=>{const h=harness({finish:false});assert.equal(await routeEmail(fixture,h.options),'uncertain');assert.deepEqual(h.sent,['sendpulse']);});
test('denied admission stops all dispatch; missing credentials send nothing',async()=>{
 const h=harness({decisions:{sendpulse:'denied'}});assert.equal(await routeEmail(fixture,h.options),'denied');assert.deepEqual(h.sent,[]);
 const k=harness({secret:false});assert.equal(await routeEmail(fixture,k.options),'unavailable');assert.deepEqual(k.calls,[]);
});
test('newsletter uses only bulk stream',async()=>{const h=harness();assert.equal(await routeEmail({...fixture,kind:'newsletter'},h.options),'accepted');assert.deepEqual(h.calls,['mailtrap']);});
test('store parameterizes database and closes connection',async()=>{
 const calls=[];let closed=0;
 const s=createEmailRouterStore(()=>({connect:async()=>{},end:async()=>{closed++;},query:async(sql,args)=>{calls.push({sql,args});return {rows:[{decision:'reserved',ok:true}]};}}));
 assert.equal(await s.reserve(fixture.jobId,'hash','sendpulse','lease'),'reserved');assert.equal(await s.finish(fixture.jobId,'sendpulse','lease','accepted','receipt'),true);await s.monitor();await s.suppress('sendpulse','receipt','hard-bounce');
 assert.equal(closed,4);assert.equal(calls[0].args[0],fixture.jobId);assert.ok(!calls[0].sql.includes(fixture.jobId));
});
import {createStagingEmailSecretReader,readEmailAdminStatus} from './email-runtime.mjs';
test('secret binding uses fixed staging stream names only',async()=>{
 const names=[];
 const reader=createStagingEmailSecretReader({mode:'isolated-fixture-only',getSecret:async n=>{names.push(n);return 'fake-key';}});
 assert.deepEqual(await reader('mailjet','transactional'),{key:'fake-key',secret:'fake-key'});
 assert.deepEqual(await reader('mailtrap','newsletter'),{key:'fake-key'});
 assert.equal(await reader('brevo','newsletter'),null);assert.equal(await reader('arbitrary','transactional'),null);
 assert.deepEqual(names,['ZERTAINITY_STAGING_EMAIL_MAILJET_TRANSACTIONAL_KEY','ZERTAINITY_STAGING_EMAIL_MAILJET_TRANSACTIONAL_SECRET','ZERTAINITY_STAGING_EMAIL_MAILTRAP_NEWSLETTER_KEY']);
 assert.throws(()=>createStagingEmailSecretReader({mode:'production',getSecret:()=>{}}));
});
test('admin status allowlists counters and fails closed on invalid caps',async()=>{
 const rows=PROVIDERS.map(p=>({provider:p.id,available:true,hour_used:'0',day_used:'0',month_used:'0',hour_cap:p.hour,day_cap:p.day,month_cap:p.month,accepted:'0',rejected:'0',uncertain:'0',contact_cap:p.contacts??null,contacts_used:'0',secret:'must-not-leak',email:'private@example.invalid'}));
 const options={mode:'isolated-fixture-only',store:{monitor:async()=>rows}};
 const result=await readEmailAdminStatus(options);assert.equal(result.status,'ok');assert.equal(result.providers.length,13);assert.equal(result.providers[0].remaining,50);assert.doesNotMatch(JSON.stringify(result),/must-not-leak|private@example/);
 rows[0].hour_cap=51;assert.deepEqual(await readEmailAdminStatus(options),{status:'unavailable',providers:[]});
});

test('Elastic Email v5 distinguishes bulk and transactional, counts one recipient, honors idempotency',async()=>{
 const tx=buildProviderRequest('elasticemail',validateEmail(fixture),key), news=buildProviderRequest('elasticemail',validateEmail({...fixture,kind:'newsletter'}),key);
 assert.equal(tx.url,'https://api.elasticemail.com/v5/emails/transactional');assert.equal(news.url,'https://api.elasticemail.com/v5/emails');
 assert.deepEqual(JSON.parse(tx.body).Recipients,{To:[fixture.to]});assert.deepEqual(JSON.parse(news.body).Recipients,[{Email:fixture.to}]);
 assert.equal(news.headers['Idempotency-Key'],fixture.jobId);assert.equal(JSON.parse(news.body).Options.TrackClicks,false);
 assert.deepEqual(await sendPrepared('elasticemail',news,async()=>new Response(JSON.stringify({state:'Failed',data:{TransactionId:'receipt'}}))),{status:'unknown'});
});
test('Loops template only: no audience mutation, missing template and bad receipt fail closed',async()=>{
 const m=validateEmail(fixture);assert.equal(buildProviderRequest('loops',m,{key:'fake-key'}),null);
 const req=buildProviderRequest('loops',m,key),body=JSON.parse(req.body);
 assert.equal(body.addToAudience,false);assert.equal(body.transactionalId,key.template);assert.equal(body.email,fixture.to);
 assert.equal(req.headers['Idempotency-Key'],fixture.jobId);
 assert.deepEqual(await sendPrepared('loops',req,async()=>new Response(JSON.stringify({success:true}))),{status:'unknown'});
});
test('OneSignal newsletter only, no segments, no unsubscribe override or billable BCC',async()=>{
 assert.equal(buildProviderRequest('onesignal',validateEmail(fixture),key),null);
 const m=validateEmail({...fixture,kind:'newsletter'});assert.equal(buildProviderRequest('onesignal',m,{key:'fake-key'}),null);
 const req=buildProviderRequest('onesignal',m,key),body=JSON.parse(req.body);
 assert.deepEqual(body.email_to,[fixture.to]);assert.equal(body.include_unsubscribed,false);assert.equal(body.target_channel,'email');assert.equal(body.email_bcc,undefined);assert.equal(body.included_segments,undefined);
 assert.deepEqual(await sendPrepared('onesignal',req,async()=>new Response(JSON.stringify({id:'receipt',errors:{invalid_email_tokens:['fixture']}}))),{status:'unknown'});
 const h=harness({decisions:{mailtrap:'unavailable',postmark:'unavailable',elasticemail:'unavailable'}});
 assert.equal(await routeEmail({...fixture,kind:'newsletter'},h.options),'accepted');assert.deepEqual(h.sent,['onesignal']);
});
test('new fixed secret names and contact monitoring',async()=>{
 const values={'ZERTAINITY_STAGING_EMAIL_LOOPS_TRANSACTIONAL_KEY':'fake-key','ZERTAINITY_STAGING_EMAIL_LOOPS_TRANSACTIONAL_TEMPLATE':key.template,'ZERTAINITY_STAGING_EMAIL_ONESIGNAL_NEWSLETTER_KEY':'fake-key','ZERTAINITY_STAGING_EMAIL_ONESIGNAL_NEWSLETTER_APP_ID':key.appId};
 const reader=createStagingEmailSecretReader({mode:'isolated-fixture-only',getSecret:async n=>values[n]});
 assert.deepEqual(await reader('loops','transactional'),{key:'fake-key',template:key.template});
 assert.deepEqual(await reader('onesignal','newsletter'),{key:'fake-key',appId:key.appId});assert.equal(await reader('onesignal','transactional'),null);
});

test('SendPulse OAuth uses fixed endpoint, injected transport and single-flight token cache',async()=>{
 const prefix='ZERTAINITY_STAGING_EMAIL_SENDPULSE_TRANSACTIONAL';
 const values={[prefix+'_CLIENT_ID']:'fixture-client',[prefix+'_CLIENT_SECRET']:'fixture-secret'};
 let calls=0;
 const reader=createStagingEmailSecretReader({mode:'isolated-fixture-only',getSecret:async n=>values[n],
  sendPulseOAuthTransport:async(url,opts)=>{
   calls++;assert.equal(url,'https://api.sendpulse.com/oauth/access_token');
   assert.equal(opts.method,'POST');assert.equal(opts.redirect,'manual');
   assert.deepEqual(JSON.parse(opts.body),{grant_type:'client_credentials',client_id:'fixture-client',client_secret:values[prefix+'_CLIENT_SECRET']});
   return new Response(JSON.stringify({access_token:'fixture-token-'+calls,token_type:'Bearer',expires_in:3600}));
  }});
 const results=await Promise.all(Array.from({length:20},()=>reader('sendpulse','transactional')));
 assert.ok(results.every(r=>r?.key==='fixture-token-1'));assert.equal(calls,1);
 assert.deepEqual(await reader('sendpulse','transactional'),{key:'fixture-token-1'});
 values[prefix+'_CLIENT_SECRET']='rotated-fixture-secret';
 assert.deepEqual(await reader('sendpulse','transactional'),{key:'fixture-token-2'});assert.equal(calls,2);
 values[prefix+'_KEY']='fixture-static-key';
 assert.deepEqual(await reader('sendpulse','transactional'),{key:'fixture-static-key'});assert.equal(calls,2);
 assert.equal(await reader('sendpulse','newsletter'),null);
});
test('SendPulse OAuth rejects non-200, invalid tokens, oversized bodies and missing credentials',async()=>{
 const read=async n=>n.endsWith('_CLIENT_ID')?'fixture-id':n.endsWith('_CLIENT_SECRET')?'fixture-secret':null;
 for(const response of [
  new Response(null,{status:302}),new Response(null,{status:401}),new Response('not-json'),new Response('x'.repeat(8193)),
  new Response(JSON.stringify({access_token:'invalid token',token_type:'Bearer',expires_in:3600})),
  new Response(JSON.stringify({access_token:'token',token_type:'Basic',expires_in:3600})),
  new Response(JSON.stringify({access_token:'token',token_type:'Bearer',expires_in:0})),
  new Response(JSON.stringify({access_token:'token',token_type:'Bearer',expires_in:7200}))
 ]){
  const reader=createStagingEmailSecretReader({mode:'isolated-fixture-only',getSecret:read,sendPulseOAuthTransport:async()=>response});
  assert.equal(await reader('sendpulse','transactional'),null);
 }
 const reader=createStagingEmailSecretReader({mode:'isolated-fixture-only',getSecret:async()=>null,sendPulseOAuthTransport:async()=>assert.fail('no request allowed')});
 assert.equal(await reader('sendpulse','transactional'),null);
 const noTransport=createStagingEmailSecretReader({mode:'isolated-fixture-only',getSecret:read});
 assert.equal(await noTransport('sendpulse','transactional'),null);
});

test('SendPulse OAuth refreshes before expiry and rejects stale exchange during rotation',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:100000});
 let secret='fixture-secret',calls=0,release;
 const reader=createStagingEmailSecretReader({mode:'isolated-fixture-only',
  getSecret:async n=>n.endsWith('_CLIENT_ID')?'fixture-id':n.endsWith('_CLIENT_SECRET')?secret:null,
  sendPulseOAuthTransport:async()=>{
   const index=++calls;
   if(index===3)await new Promise(resolve=>{release=resolve;});
   return new Response(JSON.stringify({access_token:'fixture-token-'+index,token_type:'Bearer',expires_in:120}));
  }});
 assert.deepEqual(await reader('sendpulse','transactional'),{key:'fixture-token-1'});
 t.mock.timers.tick(91000);
 assert.deepEqual(await reader('sendpulse','transactional'),{key:'fixture-token-2'});
 secret='fixture-rotated';
 const stale=reader('sendpulse','transactional');
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 secret='fixture-rotated-again';
 assert.deepEqual(await reader('sendpulse','transactional'),{key:'fixture-token-4'});
 release();assert.equal(await stale,null);
});
