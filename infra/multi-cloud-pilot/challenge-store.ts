import type { LegacyProof, LinkChallenge } from "./federated-link.ts";

const SECRET = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEGACY_ISSUER = "https://ukkqhhwsshbathamszbi.supabase.co/auth/v1";
const TTL = 5 * 60_000;
type Provider = "firebase" | "workos";
type Row = {provider:Provider; canonical_id:string; session_id:string; started_at:Date|string; expires_at:Date|string};
export type ChallengeDatabase = {
  // Implement via parameterized calls using the staging challenge bridge only.
  create: (stateHash:string, bindingHash:string, provider:Provider, canonicalId:string, sessionId:string) => Promise<boolean>;
  consume: (stateHash:string,bindingHash:string) => Promise<readonly Row[]>;
};
function hex(bytes:Uint8Array): string {
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
function randomSecret():string {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
async function digest(kind:"state"|"binding",secret:string):Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("zertainity-staging-link:"+kind+":"+secret))));
}
export async function startChallenge(
  db:ChallengeDatabase, proof:LegacyProof, provider:Provider, now:number,
):Promise<{state:string;browserBinding:string}|null>{
  // proof is obtained by the server-side verified legacy session adapter,
  // never constructed from request body/user metadata.
  if ((provider!=="firebase"&&provider!=="workos") || proof.issuer!==LEGACY_ISSUER ||
    !UUID.test(proof.canonicalId)||!UUID.test(proof.sessionId)||
    !Number.isFinite(now)||!Number.isFinite(proof.authenticatedAtMs)||
    proof.authenticatedAtMs>now||now-proof.authenticatedAtMs>TTL) return null;
  try {
    const state=randomSecret(),browserBinding=randomSecret();
    if(!await db.create(await digest("state",state),await digest("binding",browserBinding),provider,proof.canonicalId,proof.sessionId))return null;
    // The browser binding MUST be a host-only HttpOnly Secure SameSite=Lax
    // cookie on the dedicated staging origin; never put it in a URL or body.
    // Only state is passed in the external redirect.
    return {state,browserBinding};
  }catch{return null;}
}
export async function consumeStoredChallenge(
  db:ChallengeDatabase,state:string,browserBinding:string,now:number,
):Promise<LinkChallenge|null>{
  if(!SECRET.test(state)||!SECRET.test(browserBinding)||!Number.isFinite(now))return null;
  try {
    const rows=await db.consume(await digest("state",state),await digest("binding",browserBinding));
    if(rows.length!==1)return null;
    const r=rows[0];
    const startedAtMs=new Date(r.started_at).getTime(),expiresAtMs=new Date(r.expires_at).getTime();
    if((r.provider!=="firebase"&&r.provider!=="workos")||!UUID.test(r.canonical_id)||!UUID.test(r.session_id)||
      !Number.isFinite(startedAtMs)||!Number.isFinite(expiresAtMs)||startedAtMs>now||
      expiresAtMs<=now||expiresAtMs-startedAtMs>TTL)return null;
    return {provider:r.provider,canonicalId:r.canonical_id,sessionId:r.session_id,startedAtMs,expiresAtMs};
  }catch{return null;}
}
