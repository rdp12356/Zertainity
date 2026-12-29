// Private staging adapter. No HTTP route or runtime credential.
import type { Connect } from "./gateway/database.ts";
import { listLinkedWorkosSessions, revokeLinkedWorkosSession } from "./workos-session-actions.ts";
const ACTION="revoke-one-workos-session" as const;
const HEX=/^[a-f0-9]{64}$/;
const USER=/^user_[A-Za-z0-9]{1,120}$/;
const SESSION=/^session_[A-Za-z0-9]{1,120}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ISSUER="https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M";
type Binding=Parameters<Parameters<typeof listLinkedWorkosSessions>[2]>[0];
type Intent=Parameters<Parameters<typeof revokeLinkedWorkosSession>[2]>[0];
function hex(bytes:Uint8Array){return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
async function hash(kind:"state"|"binding",value:string){
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("zertainity-workos-session-intent-v1:"+kind+":"+value))));
}
function valid(b:Binding){return !!b&&typeof b.canonicalId==="string"&&UUID.test(b.canonicalId)&&
  typeof b.canonicalSessionId==="string"&&UUID.test(b.canonicalSessionId)&&b.issuer===ISSUER&&typeof b.subject==="string"&&USER.test(b.subject);}
export function createWorkosSessionIntentStore(connect:Connect){
  async function call(sql:string,args:string[]){
    const c=connect();
    try{await c.connect();const rows=(await c.query(sql,args)).rows;return rows.length===1&&rows[0]?.ok===true;}
    finally{await c.end().catch(()=>undefined);}
  }
  async function operate(kind:"create"|"consume",i:Intent){
    if(!valid(i)||i.action!==ACTION||typeof i.state!=="string"||!HEX.test(i.state)||
      typeof i.browserBinding!=="string"||!HEX.test(i.browserBinding)||typeof i.sessionId!=="string"||!SESSION.test(i.sessionId))return false;
    const args=[await hash("state",i.state),await hash("binding",i.browserBinding),i.action,i.canonicalId,i.canonicalSessionId,i.issuer,i.subject,i.sessionId];
    const prefix=kind==="create"?"create_workos_session_intent":"consume_workos_session_intent";
    return call("select zertainity_auth_pilot."+prefix+"($1::text,$2::text,$3::text,$4::uuid,$5::uuid,$6::text,$7::text,$8::text) as ok",args);
  }
  return {
    checkLink:(b:Binding)=>valid(b)?call("select zertainity_auth_pilot.workos_session_link_allowed($1::uuid,$2::uuid,$3::text,$4::text) as ok",[b.canonicalId,b.canonicalSessionId,b.issuer,b.subject]):Promise.resolve(false),
    create:(i:Intent)=>operate("create",i),
    consumeIntent:(i:Intent)=>operate("consume",i),
  };
}
// Call only with independently verified fresh proofs from the server, exact
// origin/CSRF protection, explicit confirmation and rate limits. Protect the
// binding as a secure host-only HttpOnly cookie, never a URL parameter.
export async function startWorkosSessionIntent(
  proof:Parameters<typeof listLinkedWorkosSessions>[0],api:Parameters<typeof listLinkedWorkosSessions>[1],
  store:Pick<ReturnType<typeof createWorkosSessionIntentStore>,"checkLink"|"create">,
  input:{sessionId:string;confirmation:"one-workos-session"},now:number
):Promise<{state:string;browserBinding:string}|null>{
  try{
    if(input?.confirmation!=="one-workos-session"||typeof input.sessionId!=="string"||!SESSION.test(input.sessionId))return null;
    const sessions=await listLinkedWorkosSessions(proof,api,store.checkLink,now);
    if(!sessions||sessions.filter(s=>s.id===input.sessionId).length!==1)return null;
    const state=hex(crypto.getRandomValues(new Uint8Array(32))),browserBinding=hex(crypto.getRandomValues(new Uint8Array(32)));
    if(!await store.create({state,browserBinding,action:ACTION,sessionId:input.sessionId,
      canonicalId:proof.legacy.canonicalId,canonicalSessionId:proof.legacy.sessionId,issuer:proof.workos.issuer,subject:proof.workos.subject}))return null;
    return {state,browserBinding};
  }catch{return null;}
}
