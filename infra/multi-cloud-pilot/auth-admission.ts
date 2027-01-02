// Staged server-only policy. No credentials, raw user IDs, session issuance or
// public endpoint. A trusted identity resolver and ingress limiter must run first.
import {chooseAuthProvider,suggestLinkedRecovery,type AuthProvider,type AuthFailure,type HealthMap,type SignInContext} from "./routing.ts";

const providers:readonly AuthProvider[]=["supabase","firebase","workos"];
type Operation="student-signup"|"institution"|"linked-recovery";
type Row={provider:AuthProvider;enabled:boolean;state:"healthy"|"degraded"|"down"|"quota-exhausted"|"unknown";
  observed_at_ms:unknown;quota_at_ms:unknown;latency_ms:unknown;quota_bps:unknown;
  used_minute:number;used_day:number;global_minute:number;global_day:number};
type Status="disabled"|"stale"|"healthy"|"degraded"|"down"|"quota-exhausted";
type MonitorRow={provider:AuthProvider;status:Status;quotaPercent:number|null;warning:"unknown"|"normal"|"50%"|"75%"|"90%";minuteUsed:number;dayUsed:number};
type Snapshot={enabled:AuthProvider[];health:HealthMap<AuthProvider>;monitor:MonitorRow[];globalMinute:number;globalDay:number};
const integer=(n:unknown,min:number,max:number):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=min&&n<=max;
function timestamp(n:unknown):number|null{
  if(typeof n==="string"&&/^\d{1,16}$/.test(n))n=Number(n);
  return integer(n,0,Number.MAX_SAFE_INTEGER)?n:null;
}
function row(v:unknown):v is Row{
  if(!v||typeof v!=="object"||Array.isArray(v))return false;
  const r=v as Row;
  return providers.includes(r.provider)&&typeof r.enabled==="boolean"&&
    ["healthy","degraded","down","quota-exhausted","unknown"].includes(r.state)&&
    integer(r.used_minute,0,8)&&integer(r.used_day,0,40)&&integer(r.global_minute,0,20)&&integer(r.global_day,0,100);
}
export function parseAuthAdmissionSnapshot(raw:unknown,now:number):Snapshot|null{
  if(!integer(now,0,Number.MAX_SAFE_INTEGER)||!Array.isArray(raw)||raw.length!==3||!raw.every(row)||
    new Set(raw.map(r=>r.provider)).size!==3)return null;
  const rows=raw as Row[];
  const globalMinute=rows[0].global_minute,globalDay=rows[0].global_day;
  if(rows.some(r=>r.global_minute!==globalMinute||r.global_day!==globalDay||r.used_minute>r.used_day)||
    rows.reduce((n,r)=>n+r.used_minute,0)!==globalMinute||rows.reduce((n,r)=>n+r.used_day,0)!==globalDay)return null;
  const enabled:AuthProvider[]=[],health:HealthMap<AuthProvider>={},monitor:MonitorRow[]=[];
  for(const provider of providers){
    const r=rows.find(x=>x.provider===provider)!;
    const at=timestamp(r.observed_at_ms),quotaAt=timestamp(r.quota_at_ms);
    const fresh=at!==null&&quotaAt!==null&&at<=now&&quotaAt<=now&&now-at<=60_000&&now-quotaAt<=60_000&&
      integer(r.latency_ms,0,60_000)&&integer(r.quota_bps,0,10_000)&&r.state!=="unknown";
    const quota=fresh?(r.quota_bps as number):null;
    const exhausted=fresh&&(quota!>=9000||r.used_minute>=8||r.used_day>=40||globalMinute>=20||globalDay>=100);
    const status:Status=!r.enabled?"disabled":!fresh?"stale":exhausted?"quota-exhausted":r.state as Status;
    if(r.enabled&&fresh){
      enabled.push(provider);
      health[provider]={state:exhausted?"quota-exhausted":r.state as "healthy"|"degraded"|"down"|"quota-exhausted",
        observedAtMs:Math.min(at!,quotaAt!),latencyMs:r.latency_ms as number,quotaUsedRatio:quota!/10000};
    }
    monitor.push({provider,status,quotaPercent:quota===null?null:quota/100,warning:quota===null?"unknown":quota>=9000?"90%":quota>=7500?"75%":quota>=5000?"50%":"normal",
      minuteUsed:r.used_minute,dayUsed:r.used_day});
  }
  return {enabled,health,monitor,globalMinute,globalDay};
}

type Input=
 | {kind:"public-entry";purpose:"student-signup"|"institution"}
 | {kind:"linked-recovery";context:Extract<SignInContext,{kind:"linked-recovery"}>;failedProvider:AuthProvider;failure:AuthFailure;selectedProvider:AuthProvider;confirmed:boolean};
type Dependencies={readSnapshot:()=>Promise<unknown>;reserve:(provider:AuthProvider,operation:Operation)=>Promise<boolean>;now?:()=>number};
export async function reserveStagingAuth(input:Input,deps:Dependencies):Promise<{status:"reserved";provider:AuthProvider}|{status:"unavailable"}>{
  const denied={status:"unavailable"} as const;
  try{
    if(!input||!deps||typeof deps.readSnapshot!=="function"||typeof deps.reserve!=="function")return denied;
    if(input.kind==="public-entry"&&input.purpose!=="student-signup"&&input.purpose!=="institution")return denied;
    if(input.kind==="linked-recovery"&&(input.confirmed!==true||!providers.includes(input.selectedProvider)))return denied;
    if(input.kind!=="public-entry"&&input.kind!=="linked-recovery")return denied;
    const raw=await deps.readSnapshot(),now=(deps.now??Date.now)(),s=parseAuthAdmissionSnapshot(raw,now);
    if(!s)return denied;
    let provider:AuthProvider|null,operation:Operation;
    if(input.kind==="public-entry"){
      operation=input.purpose;
      provider=chooseAuthProvider(input,s.health,s.enabled,now);
    }else if(input.kind==="linked-recovery"){
      operation="linked-recovery";
      provider=suggestLinkedRecovery(input.context,input.failedProvider,input.failure,s.health,s.enabled,now);
      if(provider!==input.selectedProvider)return denied;
    }else return denied;
    // Authoritative SQL checks current health, attestation and counts again.
    // No fallback, retries, account creation or replay of a prior credential.
    return provider&&await deps.reserve(provider,operation)===true?{status:"reserved",provider}:denied;
  }catch{return denied;}
}
