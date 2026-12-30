import type { ExternalProof } from "./federated-link.ts";
const CLIENT = "client_01MASPQZ98FNZNXQ5S989QH13M";
const ISSUER = "https://api.workos.com/user_management/" + CLIENT;
const JWKS = "https://api.workos.com/sso/jwks/" + CLIENT;
const HEX = /^[a-f0-9]{64}$/;
const SUBJECT = /^user_[A-Za-z0-9]{1,120}$/;
type Config = {
  // Server configuration only; a dedicated callback must be registered before
  // deployment. Do not take this address from a request or redirect parameter.
  callback: string;
  pkceKey: Uint8Array;
};
type Claims = Record<string, unknown>;
type VerifyJWT = (token:string, expected:{issuer:string;clientId:string;jwksUrl:string;algorithms:readonly ["RS256"]})=>Promise<Claims>;
function record(value:unknown):Claims|null{
  return value && typeof value==="object"&&!Array.isArray(value)?value as Claims:null;
}
function valid(c:Config,state:string,binding:string):boolean{
  try{
    const u=new URL(c.callback);
    return u.protocol==="https:" && u.hostname==="zertainity-auth-pilot.johanmanoj2009.workers.dev" &&
      u.port==="" && u.pathname==="/workos/callback" && !u.search && !u.hash && !u.username && !u.password &&
      c.pkceKey.byteLength===32 && HEX.test(state)&&HEX.test(binding);
  }catch{return false;}
}
function b64url(bytes:Uint8Array):string{
  return btoa(String.fromCharCode(...bytes)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
}
async function verifier(c:Config,state:string,binding:string):Promise<string>{
  // Domain-separated deterministic PKCE verifier; only server holds the key.
  // No raw verifier needs to be stored in the challenge database or browser.
  const key=await crypto.subtle.importKey("raw",Uint8Array.from(c.pkceKey),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const message=new TextEncoder().encode("zertainity-staging-workos-pkce-v1:"+state+":"+binding);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC",key,message)));
}
export async function buildWorkosReauthentication(
  config:Config,state:string,browserBinding:string,
):Promise<string|null>{
  if(!valid(config,state,browserBinding))return null;
  try{
    const v=await verifier(config,state,browserBinding);
    const challenge=b64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))));
    const url=new URL("https://api.workos.com/user_management/authorize");
    url.search=new URLSearchParams({client_id:CLIENT,provider:"authkit",response_type:"code",redirect_uri:config.callback,
      state,code_challenge:challenge,code_challenge_method:"S256",max_age:"0",prompt:"login"}).toString();
    return url.toString();
  }catch{return null;}
}
// Bound provider response size before parsing. Fetch abort signal covers the
// response stream; callers must use the native fetch transport.
async function readExchangeResponse(response:Response):Promise<unknown>{
  if(!response.body)throw new Error("Missing response");
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let bytes=0,text="";
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>128*1024){void reader.cancel().catch(()=>undefined);throw new Error("Oversized response");}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    return JSON.parse(text);
  }finally{reader.releaseLock();}
}
// Caller MUST have already atomically consumed the exact state/browser binding
// and verified the current legacy session. No raw bearer token accepted here.
export async function exchangeFreshWorkos(
  config:Config,state:string,browserBinding:string,code:string,now:number,
  verifyJWT:VerifyJWT,upstream:typeof fetch=fetch,clock:()=>number=Date.now,
):Promise<ExternalProof|null>{
  if(!valid(config,state,browserBinding)||typeof code!=="string"||!code||code.length>1024||!Number.isFinite(now))return null;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10_000);
  try{
    const response=await upstream("https://api.workos.com/user_management/authenticate",{
      method:"POST",redirect:"manual",signal:controller.signal,
      headers:{"Content-Type":"application/json",Accept:"application/json"},
      body:JSON.stringify({client_id:CLIENT,grant_type:"authorization_code",code,code_verifier:await verifier(config,state,browserBinding)})
    });
    if(!response.ok||response.redirected||response.type==="opaqueredirect"){void response.body?.cancel().catch(()=>undefined);return null;}
    const result=record(await readExchangeResponse(response)),user=record(result?.user);
    if(!result||!user||result.impersonator!=null||user.email_verified!==true||
      typeof user.id!=="string"||!SUBJECT.test(user.id)||
      typeof result.access_token!=="string"||!result.access_token||result.access_token.length>16_384)return null;
    // Bind to an official JOSE verifier against the pinned JWKS/issuer and
    // RS256 only. The AuthKit token may omit aud; client_id is mandatory.
    const c=await verifyJWT(result.access_token,{issuer:ISSUER,clientId:CLIENT,jwksUrl:JWKS,algorithms:["RS256"]});
    const checkedAt=clock();
    if(!Number.isFinite(checkedAt)||checkedAt<now||checkedAt-now>15_000)return null;
    if(c.iss!==ISSUER||c.client_id!==CLIENT||c.sub!==user.id||c.act!=null||c.impersonator!=null||
      typeof c.sid!=="string"||!/^session_[A-Za-z0-9]{1,120}$/.test(c.sid)||
      typeof c.auth_time!=="number"||!Number.isSafeInteger(c.auth_time)||c.auth_time*1000>now||checkedAt-c.auth_time*1000>300_000||
      typeof c.iat!=="number"||!Number.isSafeInteger(c.iat)||c.iat<c.auth_time||c.iat*1000>checkedAt||
      typeof c.exp!=="number"||!Number.isSafeInteger(c.exp)||c.exp<=c.iat||c.exp*1000<=checkedAt)return null;
    // Access/refresh tokens are neither logged, returned nor stored.
    return {provider:"workos",issuer:ISSUER,subject:user.id,authenticatedAtMs:c.auth_time*1000};
  }catch{return null;}finally{clearTimeout(timer);}
}


