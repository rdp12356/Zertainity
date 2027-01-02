import test from "node:test";
import assert from "node:assert/strict";
import {beginStagingTotp,verifyStagingTotp,removeStagingTotp} from "./supabase-mfa.ts";
const subject="b5c7cbab-b73d-4475-af3e-15f706efd66a",factorId="b5c7cbab-b73d-4475-af3e-15f706efd66b";
const reply=data=>({data,error:null});
function fixture(){
 let level="aal1";const calls=[];const list=[];
 const auth={projectUrl:"https://ukkqhhwsshbathamszbi.supabase.co",
 getUser:async()=>reply({user:{id:subject,is_anonymous:false,email_confirmed_at:"2026-12-01T00:00:00.000Z"}}),listFactors:async()=>reply({all:list}),
 getAuthenticatorAssuranceLevel:async()=>reply({currentLevel:level}),enroll:async()=>{calls.push("enroll");list.push({id:factorId,factor_type:"totp",status:"unverified"});return reply({id:factorId,type:"totp",totp:{secret:"AAAAAAAAAAAAAAAA",uri:"otpauth://totp/synthetic"}});},
 challengeAndVerify:async i=>{calls.push(i);level="aal2";return reply({});},unenroll:async i=>{calls.push(i);return reply({});}};
 return {auth,calls,list};
}
test("native same-user TOTP enrollment, verification and explicit AAL2 removal",async()=>{
 const {auth,calls}=fixture();const f=await beginStagingTotp(auth,subject,true);assert.equal(f.factorId,factorId);
 assert.equal(await verifyStagingTotp(auth,subject,factorId,"123456"),true);
 assert.equal(await removeStagingTotp(auth,subject,factorId,true),true);assert.equal(calls.length,3);
});
test("wrong project/account, missing consent, foreign factor and invalid code fail closed",async()=>{
 const {auth,calls}=fixture();assert.equal(await beginStagingTotp({...auth,projectUrl:"https://other.supabase.co"},subject,true),null);
 assert.equal(await beginStagingTotp(auth,factorId,true),null);assert.equal(await beginStagingTotp(auth,subject,false),null);
 assert.equal(await verifyStagingTotp(auth,subject,factorId,"123456"),false);assert.equal(await verifyStagingTotp(auth,subject,factorId,"not-code"),false);assert.equal(calls.length,0);
});
test("verified factor requires step-up to add another; removal at AAL1 denied",async()=>{
 const {auth,list,calls}=fixture();list.push({id:factorId,factor_type:"totp",status:"verified"});
 assert.equal(await beginStagingTotp(auth,subject,true),null);assert.equal(await removeStagingTotp(auth,subject,factorId,true),false);assert.equal(calls.length,0);
});
test("provider rejection and no assurance upgrade cannot report successful verification",async()=>{
 const {auth,list}=fixture();list.push({id:factorId,factor_type:"totp",status:"unverified"});
 assert.equal(await verifyStagingTotp({...auth,challengeAndVerify:async()=>({data:null,error:Error("bad code")})},subject,factorId,"123456"),false);
 assert.equal(await verifyStagingTotp({...auth,challengeAndVerify:async()=>reply({})},subject,factorId,"123456"),false);
});
