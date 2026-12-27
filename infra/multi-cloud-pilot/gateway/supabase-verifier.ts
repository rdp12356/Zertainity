import {createClient} from "@supabase/supabase-js";
import {verifyFreshSupabase} from "../federated-link.ts";
const STAGING_URL="https://ukkqhhwsshbathamszbi.supabase.co";
type SessionLookup=(sessionId:string,userId:string)=>Promise<{active:boolean;privileged:boolean;createdAtMs:number}|null>;
export function createStagingSupabaseVerifier(publishableKey:string, lookupSession:SessionLookup) {
  // Pin the project, do not accept a caller-supplied origin or service role key.
  // Prefer current publishable keys; no legacy secret-bearing JWTs accepted.
  if(!/^sb_publishable_[A-Za-z0-9_-]{20,256}$/.test(publishableKey))throw new Error("Invalid staging publishable key");
  const client=createClient(STAGING_URL,publishableKey,
    {auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  return (token:string, now:number)=>verifyFreshSupabase({
    getClaims:async token=>client.auth.getClaims(token),
    getUser:async token=>client.auth.getUser(token),
    lookupSession
  },token,now);
}
