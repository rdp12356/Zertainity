// Staging only. Never expose the assessment API key or accept a client-selected action.
import {reserveStagingAuth} from "../auth-admission.ts";
type AdmissionInput=Parameters<typeof reserveStagingAuth>[0];
type AdmissionDependencies=Parameters<typeof reserveStagingAuth>[1];
type Config={enabled:boolean;freeOnlyAttested:boolean;projectId:string;hostname:string;siteKey:string;assessmentApiKey:string};
type Action="student_signup"|"institution_signin"|"linked_recovery";
const endpoint="https://recaptchaenterprise.googleapis.com/v1/projects/zertainity-staging/assessments";
const key=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{10,256}$/.test(v);
const validConfig=(c:Config)=>c?.enabled===true&&c.freeOnlyAttested===true&&c.projectId==="zertainity-staging"&&
  typeof c.hostname==="string"&&/^zertainity-[a-z0-9-]+-johans-projects-8eb6501a\.vercel\.app$/.test(c.hostname)&&
  key(c.siteKey)&&key(c.assessmentApiKey);
const validToken=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=4096&&!/\s/.test(v);
const actionFor=(input:AdmissionInput):Action|null=>input?.kind==="public-entry"?
  input.purpose==="student-signup"?"student_signup":input.purpose==="institution"?"institution_signin":null:
  input?.kind==="linked-recovery"?"linked_recovery":null;

async function assess(token:string,action:Action,config:Config,fetcher:typeof fetch):Promise<boolean>{
  try{
    const response=await fetcher(endpoint,{
      method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":config.assessmentApiKey},
      body:JSON.stringify({event:{token,siteKey:config.siteKey,expectedAction:action}}),
      redirect:"error",signal:AbortSignal.timeout(5000)
    });
    if(!response.ok)return false;
    const body=await response.json();
    const p=body?.tokenProperties,r=body?.riskAnalysis;
    const created=typeof p?.createTime==="string"?Date.parse(p.createTime):NaN,now=Date.now();
    return p?.valid===true&&p.action===action&&p.hostname===config.hostname&&Number.isFinite(created)&&
      created<=now+5000&&now-created<=120000&&typeof r?.score==="number"&&Number.isFinite(r.score)&&r.score>=0.7&&r.score<=1;
  }catch{return false;}
}

/** Gateway composition only, not a public route. Call after trusted ingress limiting and
 * identity resolution. Reserve the authoritative staging quota BEFORE spending an assessment.
 * The DB caps ALL reservations to 100/day (at most 3100/month); denied challenges are not refunded.
 * A successful response is an admission, not an authenticated user/session or proof of identity.
 * Google enforces single-use tokens; never retry an assessment after a timeout.
 */
export async function reserveStagingAuthWithCaptcha(input:AdmissionInput,token:unknown,config:Config,
  deps:AdmissionDependencies,fetcher:typeof fetch=fetch):Promise<Awaited<ReturnType<typeof reserveStagingAuth>>>{
  const denied={status:"unavailable"} as const;
  const action=actionFor(input);
  if(!action||!validConfig(config)||!validToken(token))return denied;
  const reservation=await reserveStagingAuth(input,deps);
  if(reservation.status!=="reserved")return denied;
  return await assess(token,action,config,fetcher)?reservation:denied;
}
