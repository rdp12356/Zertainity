import test from "node:test";
import assert from "node:assert/strict";
import {requestFirebaseAccountEmail} from "./firebase-account-actions.ts";

function fixture(overrides = {}) {
  const user = {uid:"synthetic", email:"student@example.test", emailVerified:false,
    providerData:[{providerId:"password"}], ...overrides};
  const calls = [];
  const auth = {projectId:"zertainity-staging", currentUser:()=>user,
    reload:async u=>{assert.equal(u,user);calls.push("reload");},
    sendEmailVerification:async u=>{assert.equal(u,user);calls.push("verify");},
    sendPasswordResetEmail:async email=>{assert.equal(email,user.email);calls.push("recover");}};
  return {user,calls,auth};
}
test("unverified linked Firebase account requests verification using its official user object",async()=>{
  const {auth,calls} = fixture();
  assert.equal(await requestFirebaseAccountEmail(auth,"synthetic","verify-email"),"requested");
  assert.deepEqual(calls,["reload","verify"]);
});
test("already verified account has generic acknowledgement with no repeated email",async()=>{
  const {auth,calls,user} = fixture();
  auth.reload=async()=>{user.emailVerified=true;calls.push("reload");};
  assert.equal(await requestFirebaseAccountEmail(auth,"synthetic","verify-email"),"requested");
  assert.deepEqual(calls,["reload"]);
});
test("password recovery targets only the current linked Firebase email",async()=>{
  const {auth,calls} = fixture();
  assert.equal(await requestFirebaseAccountEmail(auth,"synthetic","recover-password"),"requested");
  assert.deepEqual(calls,["reload","recover"]);
});
test("project mismatch, wrong subject, signed-out user and unsupported action send nothing",async()=>{
  for(const kind of ["project","subject","signed-out","intent"]){
    const {auth,calls}=fixture();
    if(kind==="project")auth.projectId="production-project";
    if(kind==="signed-out")auth.currentUser=()=>null;
    assert.equal(await requestFirebaseAccountEmail(auth,kind==="subject"?"another":"synthetic",
      kind==="intent"?"other":"verify-email"),"unavailable");
    assert.deepEqual(calls,[]);
  }
});
test("social-only recovery and malformed or missing email fail closed",async()=>{
  for(const overrides of [{providerData:[{providerId:"google.com"}]},{email:null},{email:" "},{emailVerified:"false"},{providerData:null}]){
    const {auth,calls}=fixture(overrides);
    assert.equal(await requestFirebaseAccountEmail(auth,"synthetic","recover-password"),"unavailable");
    assert.deepEqual(calls,["reload"]);
  }
});
test("account change during refresh, reload failure and provider rejection never return raw errors",async()=>{
  for(const kind of ["switch","reload","send"]){
    const {auth,user,calls}=fixture();
    if(kind==="switch")auth.reload=async()=>{auth.currentUser=()=>({...user,uid:"other"});};
    if(kind==="reload")auth.reload=async()=>{throw Error("private provider detail");};
    if(kind==="send")auth.sendEmailVerification=async()=>{throw Error("private provider detail");};
    assert.equal(await requestFirebaseAccountEmail(auth,"synthetic","verify-email"),"unavailable");
    assert.equal(calls.includes("verify"),false);
  }
});
