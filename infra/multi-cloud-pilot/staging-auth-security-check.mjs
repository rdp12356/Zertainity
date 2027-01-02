import test from 'node:test';
import assert from 'node:assert/strict';
import {testStagingSecurity} from './staging-auth-security.ts';
const host='zertainity-pilot-johans-projects-8eb6501a.vercel.app';
const input={origin:'https://'+host,expectedHost:host,publishableKey:'sb_publishable_test',email:'auth-pilot-123@example.invalid',password:'test-fixture-password',confirmed:true};
const id='00000000-0000-4000-8000-000000000001',uid='00000000-0000-4000-8000-000000000002';
const account={id,email:input.email,email_confirmed_at:'2026-01-01T00:00:00Z',is_anonymous:false,identities:[{provider:'email'}],factors:[]};
const isolated={provider:'supabase',linked:false,canonical_id:null};
const token=(suffix,idValue=id)=>({access_token:'access-'+suffix,refresh_token:'refresh-'+suffix,user:{id:idValue}});
const response=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
function mock(steps){
 let calls=0;
 return {fetch:async(url,init)=>{
  const step=steps[calls++];assert.ok(step,'unexpected request');assert.equal(url,'https://ukkqhhwsshbathamszbi.supabase.co'+step[0]);assert.equal(init.method,step[1]);assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert.equal(init.headers.apikey,input.publishableKey);
  if(step[4])step[4](init);
  if(step[2] instanceof Error)throw step[2];
  return response(step[2],step[3]);
 },done:()=>assert.equal(calls,steps.length)};
}
const login=['/auth/v1/token?grant_type=password','POST',token('first')];
const verify=[['/auth/v1/user','GET',account],['/rest/v1/rpc/zertainity_staging_auth_status','POST',isolated]];
const logout=['/auth/v1/logout?scope=global','POST',{}];
test('origin, synthetic account and confirmation are checked before network access',async()=>{
 for(const invalid of [{...input,confirmed:false},{...input,password:'x'.repeat(73)},{...input,email:'actual@example.com'},{...input,origin:'https://www.zertainity.in'}])assert.equal(await testStagingSecurity(invalid,'password',()=>assert.fail('network')),'denied');
});
test('password smoke requires verified old-password rejection and same-user replacement sign-in',async()=>{
 let next='';
 const io=mock([login,...verify,['/auth/v1/user','PUT',account,200,i=>{const b=JSON.parse(i.body);assert.equal(b.current_password,input.password);assert.notEqual(b.password,input.password);assert.ok(new TextEncoder().encode(b.password).length <= 72 && b.password.length >= 12);next=b.password;}],['/auth/v1/token?grant_type=password','POST',{error_code:'invalid_credentials'},400,i=>assert.equal(JSON.parse(i.body).password,input.password)],['/auth/v1/token?grant_type=password','POST',token('replacement'),200,i=>assert.equal(JSON.parse(i.body).password,next)],...verify,logout]);
 assert.equal(await testStagingSecurity(input,'password',io.fetch),'passed');io.done();
});
test('session smoke proves other refresh denied and current refresh succeeds',async()=>{
 const io=mock([login,...verify,['/auth/v1/token?grant_type=password','POST',token('second')],...verify,['/auth/v1/logout?scope=others','POST',{},200,i=>assert.equal(i.headers.Authorization,'Bearer access-first')],['/auth/v1/token?grant_type=refresh_token','POST',{error_code:'refresh_token_not_found'},400,i=>assert.equal(JSON.parse(i.body).refresh_token,'refresh-second')],['/auth/v1/token?grant_type=refresh_token','POST',token('refreshed'),200,i=>assert.equal(JSON.parse(i.body).refresh_token,'refresh-first')],...verify,logout]);
 assert.equal(await testStagingSecurity(input,'sessions',io.fetch),'passed');io.done();
});
test('a linked account is denied and only its test session is signed out',async()=>{
 const io=mock([login,verify[0],['/rest/v1/rpc/zertainity_staging_auth_status','POST',{...isolated,linked:true,canonical_id:id}],['/auth/v1/logout?scope=local','POST',{}]]);
 assert.equal(await testStagingSecurity(input,'password',io.fetch),'denied');io.done();
});
test('wrong identity is denied before password update or global logout',async()=>{
 const io=mock([login,['/auth/v1/user','GET',{...account,id:uid}],['/auth/v1/logout?scope=local','POST',{}]]);
 assert.equal(await testStagingSecurity(input,'password',io.fetch),'denied');io.done();
});
test('ambiguous mutation response never counts as a pass and triggers cleanup',async()=>{
 const io=mock([login,...verify,['/auth/v1/user','PUT',new Error('network')],logout]);
 assert.equal(await testStagingSecurity(input,'password',io.fetch),'cleanup-required');io.done();
});
test('a generic refresh 400 does not prove revocation',async()=>{
 const io=mock([login,...verify,['/auth/v1/token?grant_type=password','POST',token('second')],...verify,['/auth/v1/logout?scope=others','POST',{}],['/auth/v1/token?grant_type=refresh_token','POST',{error_code:'validation_failed'},400],logout]);
 assert.equal(await testStagingSecurity(input,'sessions',io.fetch),'cleanup-required');io.done();
});
test('local logout failure overrides a pre-mutation denial',async()=>{
 const io=mock([login,['/auth/v1/user','GET',{...account,id:uid}],['/auth/v1/logout?scope=local','POST',{},503]]);
 assert.equal(await testStagingSecurity(input,'password',io.fetch),'cleanup-required');io.done();
});
