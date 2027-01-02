// Staging-only HTTP composition. Not imported by the closed Worker.
// Firebase sign-in must be fresh, and the canonical Supabase session must be
// independently verified. No identity ID, provider or browser binding is trusted from JSON.
import { startChallenge, consumeStoredChallenge, type ChallengeDatabase } from "../challenge-store.ts";
import { completeStagingLink, verifyFreshFirebase, type LegacyProof } from "../federated-link.ts";

const ORIGIN = "https://zertainity-auth-pilot.johanmanoj2009.workers.dev";
const COOKIE = "__Host-zertainity-firebase-link";
const HEX = /^[a-f0-9]{64}$/;
const MAX_BODY = 18_000;
const MAX_TOKEN = 16_384;
type FirebaseAdmin = Parameters<typeof verifyFreshFirebase>[0];
type Link = {provider:"firebase"|"workos"; issuer:string; subject:string; canonicalId:string;sessionId:string};
type Operation = "start" | "complete";
export type FirebaseLinkDependencies = {
  challenges:ChallengeDatabase;
  verifyLegacy:(token:string,now:number)=>Promise<LegacyProof|null>;
  firebaseAdmin:FirebaseAdmin;
  writeApprovedLink:(link:Link)=>Promise<boolean>;
  // A server-owned, per-request rate limiter using trusted ingress context,
  // not client-supplied keys. Must be configured; errors deny all requests.
  allowRequest:(operation:Operation)=>Promise<boolean>;
  now?:()=>number;
};
function cookie(value:string,maxAge:number) {
  return COOKIE+"="+value+"; Path=/; Max-Age="+maxAge+"; Secure; HttpOnly; SameSite=Strict";
}
function respond(status:number,data:Record<string,unknown>,binding?:string) {
  const headers = new Headers({
    "cache-control":"no-store","content-type":"application/json; charset=utf-8",
    "x-content-type-options":"nosniff","referrer-policy":"no-referrer",
    "cross-origin-resource-policy":"same-origin",
  });
  if(binding!==undefined) headers.set("set-cookie",cookie(binding,binding?300:0));
  return new Response(JSON.stringify(data),{status,headers});
}
const denied=(clear=false)=>respond(403,{status:"denied"},clear?"":undefined);
function bindingFrom(request:Request):string|null {
  const matches=(request.headers.get("cookie")??"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
  if(matches.length!==1)return null;
  const value=matches[0].slice(COOKIE.length+1);
  return HEX.test(value)?value:null;
}
function bearer(request:Request):string|null {
  const m=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.headers.get("authorization")??"");
  return m&&m[1].length<=MAX_TOKEN?m[1]:null;
}
async function body(request:Request):Promise<Record<string,unknown>|null>{
  const contentType=request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if(contentType!=="application/json"||request.headers.has("content-encoding")||!request.body)return null;
  const length=request.headers.get("content-length");
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BODY))return null;
  const reader=request.body.getReader();let size=0;const decoder=new TextDecoder("utf-8",{fatal:true});let raw="";
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>MAX_BODY){void reader.cancel().catch(()=>undefined);return null;}
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
    const parsed:unknown=JSON.parse(raw);
    return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as Record<string,unknown>:null;
  }catch{return null;}finally{reader.releaseLock();}
}
export function createFirebaseLinkHandler(deps:FirebaseLinkDependencies){
  return async (request:Request):Promise<Response>=>{
    const url=new URL(request.url);
    const operation:Operation|null=url.pathname==="/link/firebase/start"?"start":url.pathname==="/link/firebase/complete"?"complete":null;
    if(!operation||url.origin!==ORIGIN||url.search||url.hash)return respond(404,{status:"not-found"});
    if(request.method!=="POST"||request.headers.get("origin")!==ORIGIN||
       (request.headers.has("sec-fetch-site")&&request.headers.get("sec-fetch-site")!=="same-origin"))return denied();
    const legacyToken=bearer(request);
    if(!legacyToken)return denied();
    try{
      if(await deps.allowRequest(operation)!==true)return respond(429,{status:"denied"});
      const data=await body(request);if(!data)return denied();
      const now=deps.now??Date.now;
      if(operation==="start"){
        if(Object.keys(data).length!==0)return denied();
        const proof=await deps.verifyLegacy(legacyToken,now());
        if(!proof)return denied();
        const challenge=await startChallenge(deps.challenges,proof,"firebase",now());
        if(!challenge)return denied();
        return respond(200,{status:"challenge",state:challenge.state},challenge.browserBinding);
      }
      const binding=bindingFrom(request);
      if(!binding||Object.keys(data).length!==2||typeof data.state!=="string"||!HEX.test(data.state)||
         typeof data.firebaseToken!=="string"||!data.firebaseToken||data.firebaseToken.length>MAX_TOKEN)return denied();
      let verifiedLegacy:LegacyProof|null=null,writeAttempted=false,writeResolved=false;
      const result=await completeStagingLink({
        state:data.state,browserBinding:binding,legacyToken,externalTokenOrCode:data.firebaseToken,
      },{
        consumeChallenge:async(state,secret)=>{
          const challenge=await consumeStoredChallenge(deps.challenges,state,secret,now());
          return challenge?.provider==="firebase"?challenge:null;
        },
        verifyLegacy:async(token,time)=>verifiedLegacy=await deps.verifyLegacy(token,time),
        verifyExternal:(provider,token,time)=>provider==="firebase"?verifyFreshFirebase(deps.firebaseAdmin,token,time):Promise.resolve(null),
        writeApprovedLink:async(link)=>{
          // Recheck after the independent Firebase proof, before any write.
          // The live database transaction rechecks and locks the exact session and eligibility.
          const current=await deps.verifyLegacy(legacyToken,now());
          if(!current||!verifiedLegacy||current.canonicalId!==verifiedLegacy.canonicalId||
             current.sessionId!==verifiedLegacy.sessionId||current.issuer!==verifiedLegacy.issuer||
             link.provider!=="firebase"||link.canonicalId!==current.canonicalId)return false;
          writeAttempted=true;
          const written=await deps.writeApprovedLink({...link,sessionId:current.sessionId});
          writeResolved=true;return written;
        },
      },now());
      return result==="linked"?respond(200,{status:"linked"},""):writeAttempted&&!writeResolved?respond(503,{status:"unconfirmed"},""):denied(true);
    }catch{return denied(operation==="complete");}
  };
}
