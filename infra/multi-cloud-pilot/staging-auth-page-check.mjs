import {test} from "node:test";
import assert from "node:assert/strict";
import {isStagingAuthPage,isSyntheticAuthInput,testStagingSignIn,syntheticTotp} from "./staging-auth-page.ts";
const host="zertainity-abc-johans-projects-8eb6501a.vercel.app", key="sb_publishable_test_fixture";
const input={origin:"https://"+host,expectedHost:host,publishableKey:key,email:"auth-pilot-123@example.invalid",password:"synthetic-password"};
const body=(x,status=200)=>new Response(JSON.stringify(x),{status});
test("staging page requires exact preview origin and publishable key",()=>{
  assert.equal(isStagingAuthPage(input.origin,host,key),true);
  for(const bad of ["https://www.zertainity.in","http://"+host,input.origin+".evil.test","https://zertainity-other-johans-projects-8eb6501a.vercel.app"])
    assert.equal(isStagingAuthPage(bad,host,key),false);
  assert.equal(isStagingAuthPage(input.origin,host,"sb_secret_fake"),false);
});
test("synthetic-only credentials and wrong origin never trigger network",async()=>{
  for(const e of ["johan@example.com","auth-pilot-x@example.invalid","auth-pilot-123@example.com"]){
    assert.equal(isSyntheticAuthInput(e,input.password),false);
    assert.equal(await testStagingSignIn({...input,email:e},()=>{throw Error("network called")}),"denied");
  }
  assert.equal(await testStagingSignIn({...input,origin:"https://www.zertainity.in"},()=>{throw Error("network called")}),"denied");
});
test("sign-in verifies exact isolated RPC then signs out without storing tokens",async()=>{
  const seen=[];
  const mock=async(url,options)=>{
    seen.push([url,options]);
    if(seen.length===1)return body({access_token:"fixture-token"});
    if(seen.length===2)return body({provider:"supabase",linked:false,canonical_id:null});
    return new Response(null,{status:204});
  };
  assert.equal(await testStagingSignIn(input,mock),"signed-in-isolated");
  assert.equal(seen.length,3);
  assert.ok(seen.every(([url,opts])=>url.startsWith("https://ukkqhhwsshbathamszbi.supabase.co/")&&opts.redirect==="error"&&opts.credentials==="omit"));
  assert.equal(seen[0][1].headers.Authorization,undefined);
  assert.equal(seen[1][1].headers.Authorization,"Bearer fixture-token");
  assert.equal(seen[2][0].endsWith("/auth/v1/logout?scope=local"),true);
});
test("unexpected link state and RPC errors still sign out",async()=>{
  for(const rpc of [()=>body({provider:"supabase",linked:true,canonical_id:"x"}),()=>body({},403),()=>{throw Error("network");}]){
    let n=0;
    const result=await testStagingSignIn(input,async()=>{n++;if(n===1)return body({access_token:"fixture-token"});if(n===2)return rpc();return new Response(null,{status:204});});
    assert.ok(["unexpected-status","unavailable"].includes(result));
    assert.equal(n,3);
  }
});
test("cleanup failure is never reported as success",async()=>{
  let n=0;
  assert.equal(await testStagingSignIn(input,async()=>++n===1?body({access_token:"fixture-token"}):n===2?body({provider:"supabase",linked:false,canonical_id:null}):body({},503)),"logout-unverified");
});
test("bad credentials are denied; rate limiting is unavailable",async()=>{
  assert.equal(await testStagingSignIn(input,async()=>body({},400)),"denied");
  assert.equal(await testStagingSignIn(input,async()=>body({},429)),"unavailable");
});

// RFC 6238 SHA-1 vector at 59 seconds, truncated to six digits.
test("synthetic TOTP matches a known vector", async()=>{
  assert.equal(await syntheticTotp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",59000),"287082");
  await assert.rejects(syntheticTotp("not-base32!",59000));
});
