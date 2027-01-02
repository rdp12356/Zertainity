// Staging-only newsletter workflow. No live endpoint or sender key.
// Every auth sign-in is independent of these actions.
import type { Connect } from "./gateway/database.ts";
const TOKEN=/^[a-f0-9]{64}$/;
const FIXTURE=/^[a-z0-9][a-z0-9._+-]{0,100}@example\.invalid$/;
function hex(bytes:Uint8Array){return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
async function digest(kind:"confirm"|"unsubscribe",token:string){
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("zertainity-newsletter-staging:"+kind+":"+token))));
}
export function createNewsletterStore(connect:Connect){
  async function call(sql:string,args:string[]){
    const c=connect();
    try{await c.connect();const rows=(await c.query(sql,args)).rows;return rows.length===1&&rows[0]?.ok===true;}
    finally{await c.end().catch(()=>undefined);}
  }
  return {
    request:(email:string,generation:string,confirmationHash:string,unsubscribeHash:string)=>call(
      "select zertainity_newsletter_pilot.request_consent($1::text,$2::uuid,$3::text,$4::text,true) as ok",[email,generation,confirmationHash,unsubscribeHash]),
    confirm:(hash:string)=>call("select zertainity_newsletter_pilot.confirm_consent($1::text) as ok",[hash]),
    withdraw:(hash:string)=>call("select zertainity_newsletter_pilot.withdraw_consent($1::text) as ok",[hash]),
  };
}
type Store=ReturnType<typeof createNewsletterStore>;
// HMAC gives the verified sender a stable, generation-specific unsubscribe
// token without storing its plaintext in SQL. Use a distinct managed key;
// rotation must preserve earlier active unsubscribe links.
export async function deriveNewsletterUnsubscribeToken(key:Uint8Array,generation:string){
  if(key.byteLength!==32||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(generation))throw Error("invalid consent configuration");
  const k=await crypto.subtle.importKey("raw",Uint8Array.from(key),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC",k,new TextEncoder().encode("zertainity-newsletter-unsubscribe-v1:"+generation))));
}
// Caller must enforce exact-origin, abuse protection and independent IP/email
// rate limits. The sender callback may only send the requested confirmation;
// it cannot add a contact to broadcasts. The staging fixture domain is not
// deliverable; use an isolated test sink. Never log tokens or raw errors.
export async function requestNewsletterConsent(
  input:{email:string;consent:boolean},store:Store,key:Uint8Array,
  deliver:(data:{email:string;confirmationToken:string;unsubscribeToken:string})=>Promise<void>
):Promise<"received">{
  try{
    if(input?.consent!==true||typeof input.email!=="string")return "received";
    const email=input.email.trim().toLowerCase();
    if(!FIXTURE.test(email))return "received";
    const generation=crypto.randomUUID(),confirmationToken=hex(crypto.getRandomValues(new Uint8Array(32)));
    const unsubscribeToken=await deriveNewsletterUnsubscribeToken(key,generation);
    if(await store.request(email,generation,await digest("confirm",confirmationToken),await digest("unsubscribe",unsubscribeToken))){
      await deliver({email,confirmationToken,unsubscribeToken});
    }
  }catch{/* Generic public acknowledgement; operator monitoring must be redacted. */}
  return "received";
}
export async function applyNewsletterAction(store:Store,kind:"confirm"|"unsubscribe",token:string):Promise<"processed">{
  try{
    if((kind==="confirm"||kind==="unsubscribe")&&typeof token==="string"&&TOKEN.test(token)){
      const hash=await digest(kind,token);
      if(kind==="confirm")await store.confirm(hash);else await store.withdraw(hash);
    }
  }catch{/* Do not disclose contact state. */}
  return "processed";
}
