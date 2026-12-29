// Staging-only client boundary; no live UI or Worker imports this module yet.
// Only an explicitly initiated browser flow may use this. The caller renders
// the returned URL as a user-clicked link with target=_blank and rel=noopener
// noreferrer. Session bearer is obtained via the same in-memory Auth client.
const ORIGIN="https://zertainity-auth-pilot.johanmanoj2009.workers.dev";
const CLIENT="client_01MASPQZ98FNZNXQ5S989QH13M";
const STATE=/^[a-f0-9]{64}$/;
const CODE=/^[A-Za-z0-9._~-]{1,1024}$/;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
type Result="linked"|"denied"|"cancelled"|"unconfirmed";
type Channel={onmessage:((event:{data:unknown;origin:string})=>void)|null;close:()=>void};
type Dependencies={origin:string;getFreshBearer:()=>Promise<string|null>;makeChannel:(name:string)=>Channel;request:typeof fetch;now?:()=>number;setTimer:(fn:()=>void,ms:number)=>unknown;clearTimer:(timer:unknown)=>void};
type Attempt={authorizationUrl:string;target:"_blank";rel:"noopener noreferrer";result:Promise<Result>;cancel:()=>void};
function object(value:unknown):Record<string,unknown>|null{return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;}
function allowedUrl(raw:string,state:string):boolean{
 try{const u=new URL(raw),p=u.searchParams;const expected:Record<string,string>={client_id:CLIENT,provider:"authkit",response_type:"code",redirect_uri:ORIGIN+"/workos/callback",state,code_challenge_method:"S256",max_age:"0",prompt:"login"};
 return u.origin==="https://api.workos.com"&&u.pathname==="/user_management/authorize"&&!u.username&&!u.password&&!u.hash&&p.size===9&&Object.entries(expected).every(([k,v])=>p.getAll(k).length===1&&p.get(k)===v)&&p.getAll("code_challenge").length===1&&/^[A-Za-z0-9_-]{43}$/.test(p.get("code_challenge")??"");}catch{return false;}
}
async function bearer(deps:Dependencies){const token=await deps.getFreshBearer();return typeof token==="string"&&token.length<=16_384&&JWT.test(token)?token:null;}
function post(deps:Dependencies,path:string,token:string,data:Record<string,unknown>,signal?:AbortSignal){return deps.request(ORIGIN+path,{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify(data),signal});}
export async function prepareWorkosLink(deps:Dependencies):Promise<Attempt|null>{
 if(deps.origin!==ORIGIN)return null;
 const now=deps.now??Date.now,started=now();if(!Number.isFinite(started))return null;
 let channel:Channel|null=null;
 try{const token=await bearer(deps);if(!token)return null;const response=await post(deps,"/link/workos/start",token,{},AbortSignal.timeout(10_000));if(!response.ok)return null;
 const d=object(await response.json());if(!d||d.status!=="challenge"||Object.keys(d).length!==3||typeof d.state!=="string"||!STATE.test(d.state)||typeof d.authorizationUrl!=="string"||!allowedUrl(d.authorizationUrl,d.state))return null;
 const state=d.state;channel=deps.makeChannel("zertainity-staging-workos:"+state);const activeChannel=channel;
 const remaining=300_000-(now()-started);if(!Number.isFinite(remaining)||remaining<=0||remaining>300_000){channel.close();return null;}
 let resolve!:(value:Result)=>void;const result=new Promise<Result>(r=>resolve=r);let finished=false,completing=false,sent=false,timer:unknown;const controller=new AbortController();
 const close=(value:Result)=>{if(finished)return;finished=true;controller.abort();activeChannel.onmessage=null;activeChannel.close();if(timer!==undefined){deps.clearTimer(timer);timer=undefined;}resolve(value);};
 timer=deps.setTimer(()=>close(sent?"unconfirmed":"cancelled"),remaining);
 activeChannel.onmessage=async event=>{
  if(finished||completing||event.origin!==ORIGIN)return;
  const data=object(event.data);if(!data||Object.keys(data).length!==3||data.type!=="zertainity-staging-workos-code"||data.state!==state||typeof data.code!=="string"||!CODE.test(data.code))return;
  completing=true;activeChannel.onmessage=null;
  try{const current=await bearer(deps);const time=now();if(finished||!current||!Number.isFinite(time)||time<started||time-started>=300_000){close("denied");return;}
  sent=true;const r=await post(deps,"/link/workos/complete",current,{state,code:data.code},controller.signal);const outcome=object(await r.json());
  close(r.ok&&outcome?.status==="linked"&&Object.keys(outcome).length===1?"linked":(r.status===403||r.status===429)&&outcome?.status==="denied"?"denied":"unconfirmed");}catch{close(sent?"unconfirmed":"denied");}
 };
 return {authorizationUrl:d.authorizationUrl,target:"_blank",rel:"noopener noreferrer",result,cancel:()=>close(sent?"unconfirmed":"cancelled")};
 }catch{channel?.close();return null;}
}
