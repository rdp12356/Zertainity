import test from "node:test";
import assert from "node:assert/strict";
import {reserveStagingAuthWithCaptcha} from "./recaptcha-admission.ts";
const input={kind:"public-entry",purpose:"student-signup"};
const config={enabled:true,freeOnlyAttested:true,projectId:"zertainity-staging",hostname:"zertainity-synthetic-johans-projects-8eb6501a.vercel.app",siteKey:"synthetic_site_key",assessmentApiKey:"synthetic_api_key"};
const fixture=()=>{
 const now=Date.now(),calls=[];
 return {calls,now:()=>now,readSnapshot:async()=>["supabase","firebase","workos"].map((provider,i)=>({provider,enabled:true,state:"healthy",observed_at_ms:now-1000,quota_at_ms:now-1000,latency_ms:50+i,quota_bps:100,used_minute:0,used_day:0,global_minute:0,global_day:0})),reserve:async(...args)=>{calls.push(args);return true}};
};
const valid=()=>({tokenProperties:{valid:true,action:"student_signup",hostname:config.hostname,createTime:new Date().toISOString()},riskAnalysis:{score:.9}});
const response=(body=valid())=>async()=>new Response(JSON.stringify(body),{status:200});
const denied={status:"unavailable"};
test("reserves quota first and validates exact staging project, action and token properties",async()=>{
 const deps=fixture();
 const result=await reserveStagingAuthWithCaptcha(input,"synthetic-token",config,deps,async(url,init)=>{
   assert.equal(deps.calls.length,1);
   assert.equal(url,"https://recaptchaenterprise.googleapis.com/v1/projects/zertainity-staging/assessments");
   assert.equal(init.redirect,"error");
   assert.equal(init.headers["x-goog-api-key"],config.assessmentApiKey);
   assert.deepEqual(JSON.parse(init.body),{event:{token:"synthetic-token",siteKey:config.siteKey,expectedAction:"student_signup"}});
   return new Response(JSON.stringify(valid()),{status:200});
 });
 assert.deepEqual(result,{status:"reserved",provider:"firebase"});
});
test("malformed, disabled, non-staging or unattested config never reserves quota or fetches",async()=>{
 for(const c of [{...config,enabled:false},{...config,freeOnlyAttested:false},{...config,projectId:"production"},{...config,hostname:"www.zertainity.in"},{...config,assessmentApiKey:""}]){
  const d=fixture();assert.deepEqual(await reserveStagingAuthWithCaptcha(input,"synthetic-token",c,d,async()=>{assert.fail("unexpected network")}),denied);assert.equal(d.calls.length,0);
 }
 for(const token of [null,""," ","a".repeat(4097)]){
  const d=fixture();assert.deepEqual(await reserveStagingAuthWithCaptcha(input,token,config,d,async()=>{assert.fail("unexpected network")}),denied);assert.equal(d.calls.length,0);
 }
});
test("wrong action or origin, replay, expired/future token, low or missing score all fail closed",async()=>{
 const v=valid();
 for(const b of [
  {...v,tokenProperties:{...v.tokenProperties,valid:false,invalidReason:"DUPE"}},
  {...v,tokenProperties:{...v.tokenProperties,action:"institution_signin"}},
  {...v,tokenProperties:{...v.tokenProperties,hostname:"www.zertainity.in"}},
  {...v,tokenProperties:{...v.tokenProperties,createTime:new Date(Date.now()-121000).toISOString()}},
  {...v,tokenProperties:{...v.tokenProperties,createTime:new Date(Date.now()+10000).toISOString()}},
  {...v,riskAnalysis:{score:.69}},{...v,riskAnalysis:{score:"0.9"}},{...v,riskAnalysis:{score:1.1}},{}
 ]){
  const d=fixture();assert.deepEqual(await reserveStagingAuthWithCaptcha(input,"synthetic-token",config,d,response(b)),denied);assert.equal(d.calls.length,1);
 }
});
test("quota rejection never spends an assessment; network errors never retry",async()=>{
 const d=fixture();d.reserve=async()=>false;
 assert.deepEqual(await reserveStagingAuthWithCaptcha(input,"synthetic-token",config,d,async()=>{assert.fail("unexpected network")}),denied);
 for(const fail of [()=>{throw Error("offline")},()=>new Response("",{status:429}),()=>new Response("invalid json")]){
  const d=fixture();let calls=0;
  assert.deepEqual(await reserveStagingAuthWithCaptcha(input,"synthetic-token",config,d,async()=>{calls++;return fail()}),denied);
  assert.equal(calls,1);assert.equal(d.calls.length,1);
 }
});
test("institution action is derived server-side",async()=>{
 const v=valid();v.tokenProperties.action="institution_signin";
 assert.deepEqual(await reserveStagingAuthWithCaptcha({kind:"public-entry",purpose:"institution"},"synthetic-token",config,fixture(),response(v)),{status:"reserved",provider:"workos"});
});
