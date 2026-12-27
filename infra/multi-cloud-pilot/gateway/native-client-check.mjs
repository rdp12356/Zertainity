import test from "node:test";
import assert from "node:assert/strict";
import {createNativeStatusClient,parseNativeStatus} from "./native-client.ts";
const id="11111111-1111-4111-8111-111111111111";
test("strict same-provider response and canonical UUID",()=>{
  assert.deepEqual(parseNativeStatus({provider:"firebase",linked:true,canonical_id:id},"firebase"),{provider:"firebase",linked:true,canonicalId:id});
  assert.deepEqual(parseNativeStatus({provider:"workos",linked:false,canonical_id:null},"workos"),{provider:"workos",linked:false,canonicalId:null});
  for(const r of [{provider:"supabase",linked:true,canonical_id:id},{provider:"firebase",linked:true,canonical_id:"bad"},{provider:"firebase",linked:false,canonical_id:id},{provider:"firebase",linked:"true",canonical_id:id}])assert.equal(parseNativeStatus(r,"firebase").provider,null);
});
test("rejects secret keys and missing sessions without API access",async()=>{
  assert.throws(()=>createNativeStatusClient("sb_secret_key","firebase",async()=>null));
  const status=createNativeStatusClient("sb_publishable_"+"a".repeat(32),"firebase",async()=>null);
  assert.deepEqual(await status(),{provider:null,linked:false,canonicalId:null});
});
