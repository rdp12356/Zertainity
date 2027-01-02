// Server-only staging API. Never expose key or session lists to an unauthenticated caller.
import type { ExternalProof, LegacyProof } from "./federated-link.ts";
const ENVIRONMENT="environment_01MASPQZ3XWE4EX7V6N3VR5ETR";
const ISSUER="https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M";
const LEGACY="https://ukkqhhwsshbathamszbi.supabase.co/auth/v1";
const USER=/^user_[A-Za-z0-9]{1,120}$/;
const SESSION=/^session_[A-Za-z0-9]{1,120}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
type Proof={legacy:LegacyProof;workos:ExternalProof};
type Session={id:string;updatedAt:string;expiresAt:string;authMethod:string};
type API={environmentId:string;list:(subject:string)=>Promise<Session[]>;revoke:(sessionId:string)=>Promise<void>};
type CheckLink=(binding:{canonicalId:string;canonicalSessionId:string;issuer:string;subject:string})=>Promise<boolean>;
function recent(n:number,now:number){return Number.isFinite(n)&&Number.isFinite(now)&&n<=now&&now-n<=300_000;}
function binding(p:Proof,now:number){
  if(!p||p.legacy?.issuer!==LEGACY||!UUID.test(p.legacy.canonicalId)||!UUID.test(p.legacy.sessionId)||
    p.workos?.provider!=="workos"||p.workos.issuer!==ISSUER||!USER.test(p.workos.subject)||
    !recent(p.legacy.authenticatedAtMs,now)||!recent(p.workos.authenticatedAtMs,now))return null;
  return {canonicalId:p.legacy.canonicalId,canonicalSessionId:p.legacy.sessionId,issuer:ISSUER,subject:p.workos.subject};
}
// Provision the exact staging key separately; never pass a key from a request.
// The WorkOS API key is environment-scoped. Pin the environment in deployment
// as well as this adapter; this constructor cannot introspect key ownership.
export function createWorkosSessionApi(environmentId:string,key:string,request:typeof fetch=fetch):API {
  if(environmentId!==ENVIRONMENT||typeof key!=="string"||!/^sk_[A-Za-z0-9_-]{12,256}$/.test(key))throw Error("staging configuration required");
  const headers={Authorization:"Bearer "+key,Accept:"application/json"};
  const origin="https://api.workos.com";
  async function call(path:string,body?:object){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),10_000);
    try{
      const response=await request(origin+path,{method:body?"POST":"GET",redirect:"manual",cache:"no-store",signal:controller.signal,
        headers:body?{...headers,"Content-Type":"application/json"}:headers,...(body?{body:JSON.stringify(body)}:{})});
      if(!response.ok||response.redirected||response.type==="opaqueredirect"){void response.body?.cancel().catch(()=>undefined);throw Error("provider unavailable");}
      if(body){void response.body?.cancel().catch(()=>undefined);return null;}
      return await response.json();
    }finally{clearTimeout(timer);}
  }
  return {environmentId,
    list:async(subject)=>{
      if(!USER.test(subject))throw Error("invalid user");
      const rows:Session[]=[];const cursors=new Set<string>(),seen=new Set<string>();
      let after:string|undefined;
      // Bounded pages; incomplete or ambiguous listings are denied, never used
      // to infer ownership. No raw IP address, user agent or identity returned.
      for(let page=0;page<8;page++){
        const query=new URLSearchParams({order:"asc",limit:"25"});if(after)query.set("after",after);
        const json=await call("/user_management/users/"+subject+"/sessions?"+query);
        if(json?.object!=="list"||!Array.isArray(json.data)||json.data.length>25||!json.list_metadata)throw Error("invalid list");
        for(const r of json.data){
          if(r?.object!=="session"||r.user_id!==subject||typeof r.id!=="string"||!SESSION.test(r.id)||seen.has(r.id)||
             typeof r.status!=="string"||typeof r.updated_at!=="string"||typeof r.expires_at!=="string"||
             !Number.isFinite(Date.parse(r.updated_at))||!Number.isFinite(Date.parse(r.expires_at)))throw Error("invalid session");
          seen.add(r.id);
          if(r.status==="active"&&r.impersonator==null)rows.push({id:r.id,updatedAt:r.updated_at,expiresAt:r.expires_at,
            authMethod:typeof r.auth_method==="string"&&/^[a-zA-Z0-9_-]{1,40}$/.test(r.auth_method)?r.auth_method:"unknown"});
        }
        const cursor=json.list_metadata.after;
        if(cursor===null||cursor===undefined)return rows;
        if(typeof cursor!=="string"||!SESSION.test(cursor)||cursors.has(cursor))throw Error("invalid cursor");
        cursors.add(cursor);after=cursor;
      }
      throw Error("incomplete session list");
    },
    revoke:async(sessionId)=>{
      if(!SESSION.test(sessionId))throw Error("invalid session");
      await call("/user_management/sessions/revoke",{session_id:sessionId});
    },
  };
}
// Proofs are produced by trusted server verifiers (fresh WorkOS code exchange
// and live Supabase session), not by deserializing an HTTP request.
export async function listLinkedWorkosSessions(proof:Proof,api:API,checkLink:CheckLink,now:number):Promise<Session[]|null>{
  try{
    const b=binding(proof,now);
    if(!b||api.environmentId!==ENVIRONMENT||await checkLink(b)!==true)return null;
    const sessions=await api.list(b.subject);
    // Recheck after the remote list: logout, disable or unlink may occur
    // during the API call. Never expose session summaries after that change.
    if(await checkLink(b)!==true)return null;
    return sessions.filter(s=>Date.parse(s.expiresAt)>now);
  }catch{return null;}
}
type Intent=Parameters<CheckLink>[0]&{state:string;browserBinding:string;sessionId:string;action:"revoke-one-workos-session"};
// Separate single-use WorkOS intent must be issued after explicit confirmation;
// do not reuse Firebase or link intents. Server adapter must atomically check
// the exact active mapping + action + target and consume its hashed binding.
// Never enable this route before persistent intent/CSRF/rate-limit testing.
export async function revokeLinkedWorkosSession(
  proof:Proof,api:API,consumeIntent:(intent:Intent)=>Promise<boolean>,
  input:{state:string;browserBinding:string;sessionId:string;confirmation:"one-workos-session"},now:number
):Promise<"revocation-requested"|"denied"|"indeterminate">{
  let started=false;
  try{
    const b=binding(proof,now);
    if(!b||api.environmentId!==ENVIRONMENT||input.confirmation!=="one-workos-session"||typeof input.sessionId!=="string"||!SESSION.test(input.sessionId)||
      typeof input.state!=="string"||!HEX.test(input.state)||typeof input.browserBinding!=="string"||!HEX.test(input.browserBinding))return "denied";
    const sessions=await api.list(b.subject);
    if(sessions.filter(s=>s.id===input.sessionId&&Date.parse(s.expiresAt)>now).length!==1)return "denied";
    if(await consumeIntent({...b,state:input.state,browserBinding:input.browserBinding,sessionId:input.sessionId,action:"revoke-one-workos-session"})!==true)return "denied";
    started=true;await api.revoke(input.sessionId);
    return "revocation-requested";
  }catch{return started?"indeterminate":"denied";}
}
