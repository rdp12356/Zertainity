import test from "node:test";
import assert from "node:assert/strict";
import {createStagingSupabaseVerifier} from "./supabase-verifier.ts";
test("rejects secret key or unexpected key type",()=>{
  for(const key of ["","sb_secret_test_key","legacy.jwt.token"])assert.throws(()=>createStagingSupabaseVerifier(key,async()=>null));
});
test("empty token rejected before provider or session call",async()=>{
  let calls=0;
  const verify=createStagingSupabaseVerifier("sb_publishable_"+"a".repeat(32),async()=>{calls++;return null;});
  assert.equal(await verify("",Date.now()),null);
  assert.equal(calls,0);
});
