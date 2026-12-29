// Staging-only HTTP composition. The closed Worker does not import this module.
// The initiating page must keep its verified Supabase session in memory, open
// the authorization URL with noopener, and use the state-bound same-origin channel.
import { startChallenge, consumeStoredChallenge, type ChallengeDatabase } from "../challenge-store.ts";
import { completeStagingLink, type LegacyProof } from "../federated-link.ts";
import { buildWorkosReauthentication, exchangeFreshWorkos } from "../workos-fresh.ts";

const ORIGIN="https://zertainity-auth-pilot.johanmanoj2009.workers.dev";
const COOKIE="__Host-zertainity-workos-link";
const HEX=/^[a-f0-9]{64}$/;
const CODE=/^[A-Za-z0-9._~-]{1,1024}$/;
const MAX_BODY=2048;
const MAX_TOKEN=16_384;
type Operation="start"|"complete";
type Config=Parameters<typeof buildWorkosReauthentication>[0];
type VerifyJWT=Parameters<typeof exchangeFreshWorkos>[5];
type Link={provider:"firebase"|"workos";issuer:string;subject:string;canonicalId:string;sessionId:string};
export type WorkosLinkDependencies={
  challenges:ChallengeDatabase;
  config:Config;
  verifyJWT:VerifyJWT;
  verifyLegacy:(token:string,now:number)=>Promise<LegacyProof|null>;
  writeApprovedLink:(link:Link)=>Promise<boolean>;
  allowRequest:(operation:Operation)=>Promise<boolean>;
  upstream?:typeof fetch;
  now?:()=>number;
};
function headers(){return new Headers({"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","cross-origin-resource-policy":"same-origin","x-frame-options":"DENY"});}
function reply(status:number,data:Record<string,unknown>,binding?:string){
  const h=headers();h.set("content-type","application/json; charset=utf-8");
  if(binding!==undefined)h.set("set-cookie",`${COOKIE}=${binding}; Path=/; Max-Age=${binding?300:0}; Secure; HttpOnly; SameSite=Strict`);
  return new Response(JSON.stringify(data),{status,headers:h});
}
const denied=(clear=false)=>reply(403,{status:"denied"},clear?"":undefined);
function bindingFrom(request:Request){
  const pairs=(request.headers.get("cookie")??"").split(";").map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+"="));
  const binding=pairs.length===1?pairs[0].slice(COOKIE.length+1):"";
  return HEX.test(binding)?binding:null;
}
function bearer(request:Request){
  const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.headers.get("authorization")??"");
  return match&&match[1].length<=MAX_TOKEN?match[1]:null;
}
async function body(request:Request):Promise<Record<string,unknown>|null>{
  if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json"||request.headers.has("content-encoding")||!request.body)return null;
  const n=request.headers.get("content-length");if(n!==null&&(!/^\d+$/.test(n)||Number(n)>MAX_BODY))return null;
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,raw="";
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){void reader.cancel().catch(()=>undefined);return null;}raw+=decoder.decode(value,{stream:true});}
    const parsed:unknown=JSON.parse(raw+decoder.decode());return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as Record<string,unknown>:null;
  }catch{return null;}finally{reader.releaseLock();}
}
// GET never consumes a challenge, exchanges a token or links an identity. The
// static script removes the code from the URL then relays only code/state to an
// random-state, same-origin BroadcastChannel. The initiating page must validate
// state and POST complete with its own in-memory Supabase bearer. It opens the
// provider using noopener/noreferrer; unsupported channels mean restart, not storage.
function callback(request:Request,url:URL){
  if(request.method!=="GET"||url.hash||url.searchParams.size!==2||url.searchParams.getAll("code").length!==1||url.searchParams.getAll("state").length!==1||!CODE.test(url.searchParams.get("code")??"")||!HEX.test(url.searchParams.get("state")??""))return denied();
  const nonce=Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,"0")).join("");
  const h=headers();h.set("content-type","text/html; charset=utf-8");h.set("content-security-policy",`default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
  // Do not reflect any callback query data into HTML or any network request.
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Zertainity staging sign-in</title><p id="status">Return to the original Zertainity staging window to finish linking. If it was closed, restart.</p><script nonce="${nonce}">(()=>{const q=new URLSearchParams(location.search);const code=q.get('code'),state=q.get('state');history.replaceState(null,'','/workos/callback');if(typeof BroadcastChannel==='function'){const relay=new BroadcastChannel('zertainity-staging-workos:'+state);relay.postMessage({type:'zertainity-staging-workos-code',code,state});relay.close();window.close();}})();</script></html>`;
  return new Response(html,{status:200,headers:h});
}
export function createWorkosLinkHandler(deps:WorkosLinkDependencies){
  return async(request:Request):Promise<Response>=>{
    const url=new URL(request.url);if(url.origin!==ORIGIN)return reply(404,{status:"not-found"});
    if(url.pathname==="/workos/callback")return callback(request,url);
    const op:Operation|null=url.pathname==="/link/workos/start"?"start":url.pathname==="/link/workos/complete"?"complete":null;
    if(!op||url.search||url.hash)return reply(404,{status:"not-found"});
    if(request.method!=="POST"||request.headers.get("origin")!==ORIGIN||(request.headers.has("sec-fetch-site")&&request.headers.get("sec-fetch-site")!=="same-origin"))return denied();
    const token=bearer(request);if(!token)return denied();
    try{
      if(await deps.allowRequest(op)!==true)return reply(429,{status:"denied"});
      const data=await body(request);if(!data)return denied();
      const now=deps.now??Date.now;
      if(op==="start"){
        if(Object.keys(data).length!==0)return denied();
        const proof=await deps.verifyLegacy(token,now());if(!proof)return denied();
        const challenge=await startChallenge(deps.challenges,proof,"workos",now());if(!challenge)return denied();
        const authorizationUrl=await buildWorkosReauthentication(deps.config,challenge.state,challenge.browserBinding);
        if(!authorizationUrl)return denied();
        return reply(200,{status:"challenge",state:challenge.state,authorizationUrl},challenge.browserBinding);
      }
      const binding=bindingFrom(request);
      if(!binding||Object.keys(data).length!==2||typeof data.state!=="string"||!HEX.test(data.state)||typeof data.code!=="string"||!CODE.test(data.code))return denied();
      const state=data.state,code=data.code;let verifiedLegacy:LegacyProof|null=null, writeAttempted=false,writeResolved=false;
      const result=await completeStagingLink({state,browserBinding:binding,legacyToken:token,externalTokenOrCode:code},{
        consumeChallenge:async(s,b)=>{const c=await consumeStoredChallenge(deps.challenges,s,b,now());return c?.provider==="workos"?c:null;},
        verifyLegacy:async(t,time)=>verifiedLegacy=await deps.verifyLegacy(t,time),
        verifyExternal:(provider,external,time)=>provider==="workos"?exchangeFreshWorkos(deps.config,state,binding,external,time,deps.verifyJWT,deps.upstream,now):Promise.resolve(null),
        writeApprovedLink:async(link)=>{
          const current=await deps.verifyLegacy(token,now());
          if(!current||!verifiedLegacy||current.canonicalId!==verifiedLegacy.canonicalId||current.sessionId!==verifiedLegacy.sessionId||current.issuer!==verifiedLegacy.issuer||link.provider!=="workos"||link.canonicalId!==current.canonicalId)return false;
          writeAttempted=true;
          const written=await deps.writeApprovedLink({...link,sessionId:current.sessionId});
          writeResolved=true;return written;
        },
      },now());
      return result==="linked"?reply(200,{status:"linked"},""):writeAttempted&&!writeResolved?reply(503,{status:"unconfirmed"},""):denied(true);
    }catch{return denied(op==="complete");}
  };
}
