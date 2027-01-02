import {test} from "node:test";
import assert from "node:assert/strict";
import {hostedAuthBuild, isPublishableKey, STAGING_SUPABASE_ORIGIN as stage, PRODUCTION_SUPABASE_ORIGIN as prod, PILOT_BRANCH as branch} from "./hosting-auth-build.ts";
const pub = "sb_publishable_" + "a".repeat(20);
const preview = {VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:branch};
const production = {VERCEL_ENV:"production"};
test("hosted previews cannot access production or arbitrary projects",()=>{
  for(const url of [prod, prod+"/", "https://arbitrary.supabase.co", stage+"/",stage+"@evil.example","", "http://ukkqhhwsshbathamszbi.supabase.co"])
    assert.equal(hostedAuthBuild(preview,url,pub).blocked,true);
  assert.equal(hostedAuthBuild(preview,stage,pub).blocked,false);
  assert.equal(hostedAuthBuild({...preview,VERCEL_GIT_COMMIT_REF:"other"},stage,pub).blocked,true);
  assert.equal(hostedAuthBuild({CF_PAGES:"1",CF_PAGES_BRANCH:"other"},stage,pub).blocked,true);
  assert.equal(hostedAuthBuild({VERCEL:"1"},prod,pub).blocked,true);
});
test("production exact backend and public key are mandatory on both hosts",()=>{
  for(const env of [production,{CF_PAGES:"1",CF_PAGES_BRANCH:"main"}]){
    assert.equal(hostedAuthBuild(env,prod,pub).blocked,false);
    for(const [url,key] of [[stage,pub],[prod,"sb_secret_fake"],[prod,""],[prod+"/",pub]])
      assert.throws(()=>hostedAuthBuild(env,url,key),/Hosted production/);
  }
  assert.equal(hostedAuthBuild({}, "https://example.supabase.co", pub).blocked,false);
});
test("legacy client keys are anon only",()=>{
  const jwt=role=>["e30",Buffer.from(JSON.stringify({role})).toString("base64url"),"fixture"].join(".");
  assert.equal(isPublishableKey(jwt("anon")),true);
  assert.equal(isPublishableKey(jwt("service_role")),false);
  assert.equal(isPublishableKey("broken"),false);
});
test("standalone smoke page is bound to the deployment, branch, preview and opt-in",()=>{
  const env={...preview,VERCEL_URL:"zertainity-preview-johans-projects-8eb6501a.vercel.app",VITE_AUTH_STAGING_ENABLED:"true",VITE_AUTH_STAGING_PUBLISHABLE_KEY:pub};
  assert.equal(hostedAuthBuild(env,"","").stagingPage,true);
  for(const change of [{VERCEL_URL:"admin.zertainity.in"},{VERCEL_ENV:"production"},{VERCEL_GIT_COMMIT_REF:"main"},{VITE_AUTH_STAGING_ENABLED:"false"},{VITE_AUTH_STAGING_PUBLISHABLE_KEY:"sb_secret_fake"}]){
    const result=hostedAuthBuild({...env,...change},prod,pub);
    assert.equal(result.stagingPage,false);
    assert.equal(result.stagingKey,"");
  }
});
