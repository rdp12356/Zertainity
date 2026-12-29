import type { Connect } from "./gateway/database.ts";
import { verifyFreshFirebase, verifyFreshSupabase } from "./federated-link.ts";
const ACTION = "revoke-all-firebase-sessions" as const;
const ISSUER = "https://securetoken.google.com/zertainity-staging";
const HEX = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TTL = 300_000;
type Binding = { state:string; browserBinding:string; action:typeof ACTION; canonicalId:string; canonicalSessionId:string; issuer:string; subject:string };
type Consumed = { startedAtMs:number; expiresAtMs:number };
const sql = {
  create: "select zertainity_auth_pilot.create_revocation_intent($1::text,$2::text,$3::text,$4::uuid,$5::uuid,$6::text,$7::text) as ok",
  consume: "select * from zertainity_auth_pilot.consume_revocation_intent($1::text,$2::text,$3::text,$4::uuid,$5::uuid,$6::text,$7::text)",
};
function hex(bytes:Uint8Array) { return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join(""); }
async function digest(kind:"state"|"binding",s:string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("zertainity-staging-revocation-v1:"+kind+":"+s))));
}
function valid(b:Binding) {
  return b.action===ACTION && typeof b.state==="string" && HEX.test(b.state) &&
    typeof b.browserBinding==="string" && HEX.test(b.browserBinding) && UUID.test(b.canonicalId) &&
    UUID.test(b.canonicalSessionId) && b.issuer===ISSUER && typeof b.subject==="string" && !!b.subject.trim() && b.subject.length<=128;
}
async function args(b:Binding) {
  return [await digest("state",b.state),await digest("binding",b.browserBinding),b.action,b.canonicalId,b.canonicalSessionId,b.issuer,b.subject];
}
// Connect only through the isolated no-login bridge/approved future runtime
// credential. This module intentionally does not create a login or an endpoint.
export function createRevocationIntentStore(connect:Connect) {
  async function query(statement:string,values:string[]) {
    const conn=connect();
    try { await conn.connect(); return (await conn.query(statement,values)).rows; }
    finally { await conn.end().catch(()=>undefined); }
  }
  return {
    create: async(b:Binding):Promise<boolean>=>{
      if(!valid(b))return false;
      const rows=await query(sql.create,await args(b));
      return rows.length===1&&rows[0]?.ok===true;
    },
    consumeApprovedIntent: async(b:Binding,now:number):Promise<Consumed|null>=>{
      if(!valid(b)||!Number.isFinite(now))return null;
      const rows=await query(sql.consume,await args(b));
      if(rows.length!==1)return null;
      const r=rows[0];
      if(!(typeof r.started_at==="string"||r.started_at instanceof Date)||!(typeof r.expires_at==="string"||r.expires_at instanceof Date))return null;
      const startedAtMs=new Date(r.started_at).getTime(),expiresAtMs=new Date(r.expires_at).getTime();
      if(!Number.isFinite(startedAtMs)||!Number.isFinite(expiresAtMs)||startedAtMs>now||expiresAtMs<=now||expiresAtMs-startedAtMs>TTL)return null;
      return {startedAtMs,expiresAtMs};
    },
  };
}
type Store = Pick<ReturnType<typeof createRevocationIntentStore>,"create">;
type FirebaseAdmin=Parameters<typeof verifyFreshFirebase>[0]&{app:{options:{projectId?:string}}};
type SupabaseAuth=Parameters<typeof verifyFreshSupabase>[0];
// Caller must enforce exact-origin CSRF, per-user/IP rate limits, a conscious
// confirmation UI and a secure host-only HttpOnly cookie for browserBinding.
// Both proof tokens are independently verified, never stored or returned.
export async function startFirebaseRevocationIntent(
  store:Store,legacyAuth:SupabaseAuth,firebase:FirebaseAdmin,
  input:{confirmation:"all-firebase-sessions";canonicalToken:string;firebaseToken:string},now:number
):Promise<{state:string;browserBinding:string}|null>{
  if(!input||input.confirmation!=="all-firebase-sessions"||
      typeof input.canonicalToken!=="string"||typeof input.firebaseToken!=="string"||!Number.isFinite(now))return null;
  try{
    if(firebase.app.options.projectId!=="zertainity-staging")return null;
    const legacy=await verifyFreshSupabase(legacyAuth,input.canonicalToken,now);
    const external=await verifyFreshFirebase(firebase,input.firebaseToken,now);
    if(!legacy||!external)return null;
    const state=hex(crypto.getRandomValues(new Uint8Array(32))),browserBinding=hex(crypto.getRandomValues(new Uint8Array(32)));
    if(!await store.create({state,browserBinding,action:ACTION,canonicalId:legacy.canonicalId,canonicalSessionId:legacy.sessionId,
      issuer:external.issuer,subject:external.subject}))return null;
    return {state,browserBinding};
  }catch{return null;}
}
