import {createClient} from "@supabase/supabase-js";
const STAGING_URL="https://ukkqhhwsshbathamszbi.supabase.co";
type Provider="supabase"|"firebase"|"workos";
type Status={provider:Provider|null;linked:boolean;canonicalId:string|null};
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const denied=():Status=>({provider:null,linked:false,canonicalId:null});
export function parseNativeStatus(value:unknown,expected:Provider):Status {
  if(!value||typeof value!=="object"||Array.isArray(value))return denied();
  const r=value as Record<string,unknown>;
  if(r.provider!==expected||typeof r.linked!=="boolean")return denied();
  if(r.linked===false&&r.canonical_id===null)return {provider:expected,linked:false,canonicalId:null};
  if(r.linked===true&&typeof r.canonical_id==="string"&&UUID.test(r.canonical_id))return {provider:expected,linked:true,canonicalId:r.canonical_id};
  return denied();
}
export function createNativeStatusClient(publishableKey:string,provider:Provider,getAccessToken:()=>Promise<string|null>) {
  if(!/^sb_publishable_[A-Za-z0-9_-]{20,256}$/.test(publishableKey))throw new Error("Invalid staging publishable key");
  // Native integration validates the provider JWT; do not decode or translate it.
  // Never use this staging-only client for production reads, writes, or admin actions.
  return async ():Promise<Status>=>{
    try{
      const token=await getAccessToken();
      if(typeof token!=="string"||!token||token.length>16384)return denied();
      // Pin one token per status request; no stale or cross-provider retry.
      const client=createClient(STAGING_URL,publishableKey,{accessToken:async()=>token});
      const {data,error}=await client.rpc("zertainity_staging_auth_status");
      return error?denied():parseNativeStatus(data,provider);
    }catch{return denied();}
  };
}
