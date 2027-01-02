import type { Connect } from "./gateway/database.ts";
// Staging-only Resend webhook proof and suppression. Not imported by the
// closed Worker. No sending key, contact sync, or auth account access.
// Official Resend/Svix format: signed bytes are id.timestamp.raw_body.
const ORIGIN="https://zertainity-auth-pilot.johanmanoj2009.workers.dev";
const PATH="/webhooks/newsletter/resend";
const MAX=64*1024;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ID=/^[A-Za-z0-9_-]{8,128}$/;
const FIXTURE=/^[a-z0-9][a-z0-9._+-]{0,100}@example\.invalid$/;
const FROM="Zertainity Updates <newsletter@zertainity.in>";
type Suppression={eventId:string;emailId:string;email:string;reason:"complaint"|"hard-bounce"};
type Result="applied"|"duplicate"|"unknown"|"denied";
type Options={signingKey:Uint8Array;apply:(event:Suppression)=>Promise<Result>;now?:()=>number};
const encoder=new TextEncoder();
function response(status:number){return new Response(null,{status,headers:{"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer"}});}
function bytes(s:string):Uint8Array|null{
  if(!/^[A-Za-z0-9+/]{43}=$/.test(s))return null;
  try{const raw=atob(s);return Uint8Array.from(raw,c=>c.charCodeAt(0));}catch{return null;}
}
async function rawBody(req:Request):Promise<Uint8Array|null>{
  if(!req.body||req.headers.has("content-encoding")||req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return null;
  const size=req.headers.get("content-length");
  if(size!==null&&(!/^\d+$/.test(size)||Number(size)>MAX))return null;
  const reader=req.body.getReader();const chunks:Uint8Array[]=[];let length=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;
      if(length>MAX){void reader.cancel().catch(()=>undefined);return null;}chunks.push(value);}
    const out=new Uint8Array(length);let offset=0;for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length;}return out;
  }catch{return null;}finally{reader.releaseLock();}
}
function object(x:unknown):Record<string,unknown>|null{return x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;}
export function parseStagingResendSigningKey(secret:string):Uint8Array{
  const key=typeof secret==="string"&&secret.startsWith("whsec_")?bytes(secret.slice(6)):null;
  if(!key||key.byteLength!==32)throw Error("Invalid webhook signing configuration");
  return key;
}
export function createNewsletterWebhook(opts:Options){
  if(opts.signingKey.byteLength!==32)throw Error("Invalid webhook signing configuration");
  // Keep the signing key server-only. Rotating keys requires configuration,
  // not trusting a value supplied in a webhook request.
  const keyBytes=Uint8Array.from(opts.signingKey);
  return async(req:Request):Promise<Response>=>{
    const url=new URL(req.url);
    if(url.origin!==ORIGIN||url.pathname!==PATH||url.search||url.hash)return response(404);
    if(req.method!=="POST")return response(405);
    const id=req.headers.get("svix-id"),time=req.headers.get("svix-timestamp"),signature=req.headers.get("svix-signature");
    const now=(opts.now??Date.now)();
    if(!id||!ID.test(id)||!time||!/^\d{10}$/.test(time)||!signature||signature.length>1024||!Number.isFinite(now)||Math.abs(now-Number(time)*1000)>300_000)return response(400);
    try{
      const raw=await rawBody(req);if(!raw)return response(400);
      // Verify bytes before parsing JSON. Multiple v1 signatures support
      // provider-side key rotation; unsupported versions are never accepted.
      const prefix=encoder.encode(id+"."+time+".");
      const signed=new Uint8Array(prefix.length+raw.length);
      signed.set(prefix);signed.set(raw,prefix.length);
      const key=await crypto.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-256"},false,["verify"]);
      let valid=false;
      const candidates=signature.split(/ +/);
      if(candidates.length>8)return response(400);
      for(const candidate of candidates){
        const match=/^v1,(.+)$/.exec(candidate);
        const mac=match&&bytes(match[1]);
        if(mac&&await crypto.subtle.verify("HMAC",key,Uint8Array.from(mac),signed))valid=true;
      }
      if(!valid)return response(400);
      const event=object(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)));
      if(!event)return response(400);
      const data=object(event.data);
      let reason:Suppression["reason"];
      if(event.type==="email.complained")reason="complaint";
      else if(event.type==="email.bounced"&&object(data?.bounce)?.type==="Permanent")reason="hard-bounce";
      else return response(204);
      // Even a valid signature is insufficient: the adapter requires a
      // registered newsletter send ID and matching exact fixture recipient.
      if(!data||!(data.from===FROM||data.from==="newsletter@zertainity.in")||
        typeof data.email_id!=="string"||!UUID.test(data.email_id)||!Array.isArray(data.to)||data.to.length!==1||
        typeof data.to[0]!=="string"||!FIXTURE.test(data.to[0]))return response(204);
      const result=await opts.apply({eventId:id,emailId:data.email_id,email:data.to[0],reason});
      return result==="applied"||result==="duplicate"?response(204):response(503);
    }catch{return response(503);}
  };
}

export function createNewsletterDeliveryStore(connect:Connect){
  async function call(sql:string,args:string[]):Promise<unknown>{
    const connection=connect();
    try{await connection.connect();const rows=(await connection.query(sql,args)).rows;return rows.length===1?rows[0]?.result:null;}
    finally{await connection.end().catch(()=>undefined);}
  }
  return {
    record:async(emailId:string,email:string,generation:string):Promise<boolean>=>{
      if(!UUID.test(emailId)||!FIXTURE.test(email)||!UUID.test(generation))return false;
      return await call("select zertainity_newsletter_pilot.record_delivery($1::uuid,$2::text,$3::uuid) as result",[emailId,email,generation])===true;
    },
    apply:async(event:Suppression):Promise<Result>=>{
      if(!ID.test(event.eventId)||!UUID.test(event.emailId)||!FIXTURE.test(event.email)||
        !["hard-bounce","complaint"].includes(event.reason))return "denied";
      const result=await call("select zertainity_newsletter_pilot.apply_delivery_suppression($1::text,$2::uuid,$3::text,$4::text) as result",
        [event.eventId,event.emailId,event.email,event.reason]);
      return result==="applied"||result==="duplicate"||result==="unknown"||result==="denied"?result:"denied";
    },
  };
}
