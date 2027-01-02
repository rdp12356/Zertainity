// Staging-only manual disconnect. Not imported by the closed Worker.
// A fresh canonical Supabase session is required; the external provider need
// not be reachable. This removes only Zertainity access, not provider sessions.
import type {LegacyProof} from '../federated-link.ts';
const ORIGIN='https://zertainity-auth-pilot.johanmanoj2009.workers.dev';
const ISSUER='https://ukkqhhwsshbathamszbi.supabase.co/auth/v1';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX=512;
type Provider='firebase'|'workos';
type Deps={verifyLegacy:(token:string,now:number)=>Promise<LegacyProof|null>;disconnect:(provider:Provider,canonicalId:string,sessionId:string)=>Promise<boolean>;allowRequest:(op:'complete')=>Promise<boolean>;now?:()=>number};
function reply(status:number,result:string){return new Response(JSON.stringify({status:result}),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin','x-frame-options':'DENY'}});}
function bearer(r:Request){const m=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(r.headers.get('authorization')??'');return m&&m[1].length<=16_384?m[1]:null;}
async function confirmation(r:Request){
 if(r.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||r.headers.has('content-encoding')||!r.body)return false;
 const n=r.headers.get('content-length');if(n!==null&&(!/^\d+$/.test(n)||Number(n)>MAX))return false;
 const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){void reader.cancel().catch(()=>undefined);return false;}raw+=decoder.decode(value,{stream:true});}
 const d:unknown=JSON.parse(raw+decoder.decode());return !!d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).length===1&&'confirm' in d&&d.confirm==='disconnect-provider';}catch{return false;}finally{reader.releaseLock();}
}
export function createDisconnectHandler(deps:Deps){return async(r:Request):Promise<Response>=>{
 const u=new URL(r.url);const provider:Provider|null=u.pathname==='/link/firebase/disconnect'?'firebase':u.pathname==='/link/workos/disconnect'?'workos':null;
 if(u.origin!==ORIGIN||!provider||u.search||u.hash)return reply(404,'not-found');
 if(r.method!=='POST'||r.headers.get('origin')!==ORIGIN||(r.headers.has('sec-fetch-site')&&r.headers.get('sec-fetch-site')!=='same-origin'))return reply(403,'denied');
 const token=bearer(r);if(!token)return reply(403,'denied');
 let attempted=false;
 try{if(await deps.allowRequest('complete')!==true)return reply(429,'denied');if(!await confirmation(r))return reply(403,'denied');
 const now=(deps.now??Date.now)();const proof=await deps.verifyLegacy(token,now);const checked=(deps.now??Date.now)();
 if(!proof||proof.issuer!==ISSUER||!UUID.test(proof.canonicalId)||!UUID.test(proof.sessionId)||!Number.isFinite(proof.authenticatedAtMs)||!Number.isFinite(now)||!Number.isFinite(checked)||checked<now||proof.authenticatedAtMs>now||checked-proof.authenticatedAtMs>300_000)return reply(403,'denied');
 attempted=true;return await deps.disconnect(provider,proof.canonicalId,proof.sessionId)===true?reply(200,'disconnected'):reply(403,'denied');
 }catch{return attempted?reply(503,'unconfirmed'):reply(403,'denied');}
};}
