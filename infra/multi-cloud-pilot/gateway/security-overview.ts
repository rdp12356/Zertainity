// Server-only staging read model. No password, factor, provider subject, or token is returned.
import type {Connect} from './database.ts';
import type {LegacyProof} from '../federated-link.ts';
const ISSUER='https://ukkqhhwsshbathamszbi.supabase.co/auth/v1';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDERS=['supabase','firebase','workos'] as const;
type Provider=typeof PROVIDERS[number];
type State='linked'|'approved'|'not-linked'|'reconnect-blocked';
export type SecurityOverview=ReadonlyArray<{provider:Provider;state:State}>;
export function parseOverview(rows:unknown):SecurityOverview|null{
 if(!Array.isArray(rows)||rows.length!==3)return null;
 const result: {provider:Provider;state:State}[]=[];
 for(const provider of PROVIDERS){
   const matching=rows.filter(r=>r&&typeof r==='object'&&!Array.isArray(r)&&r.provider===provider);
   if(matching.length!==1)return null;
   const row=matching[0];
   if(Object.keys(row).length!==2||!['linked','approved','not-linked','reconnect-blocked'].includes(row.state)|| (provider==='supabase'&&row.state!=='linked'))return null;
   result.push({provider,state:row.state});
 }
 return result;
}
export function makeSecurityOverviewDatabase(connect:Connect){
 return async(user:string,session:string):Promise<SecurityOverview|null>=>{
  if(!UUID.test(user)||!UUID.test(session))return null;
  const conn=connect();
  try{
   await conn.connect();
   const role=(await conn.query("select current_user as role,has_table_privilege(current_user,'zertainity_auth_pilot.links','SELECT') as direct_links,has_table_privilege(current_user,'zertainity_auth_pilot.approvals','SELECT') as direct_approvals,has_function_privilege(current_user,'zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid)','EXECUTE') as can_disconnect,has_function_privilege(current_user,'zertainity_auth_pilot.security_overview(uuid,uuid)','EXECUTE') as can_read")).rows;
   if(role.length!==1||role[0].role!=='zertainity_auth_settings'||role[0].direct_links!==false||role[0].direct_approvals!==false||role[0].can_disconnect!==false||role[0].can_read!==true)return null;
   return parseOverview((await conn.query('select * from zertainity_auth_pilot.security_overview($1::uuid,$2::uuid)',[user,session])).rows);
  }catch{return null;}finally{await conn.end().catch(()=>undefined);}
 };
}
type Deps={verifyLegacy:(token:string,now:number)=>Promise<LegacyProof|null>;read:(canonical:string,session:string)=>Promise<SecurityOverview|null>;allowRequest:()=>Promise<boolean>;now?:()=>number};
export function createSecurityOverview(deps:Deps){
 return async(token:string):Promise<SecurityOverview|null>=>{
  if(typeof token!=='string'||token.length>16384||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))return null;
  try{
   if(await deps.allowRequest()!==true)return null;
   const now=(deps.now??Date.now)();
   const proof=await deps.verifyLegacy(token,now);
   const checked=(deps.now??Date.now)();
   if(!proof||proof.issuer!==ISSUER||!UUID.test(proof.canonicalId)||!UUID.test(proof.sessionId)||!Number.isFinite(proof.authenticatedAtMs)||!Number.isFinite(now)||!Number.isFinite(checked)||checked<now||proof.authenticatedAtMs>now||checked-proof.authenticatedAtMs>300000)return null;
   return parseOverview(await deps.read(proof.canonicalId,proof.sessionId));
  }catch{return null;}
 };
}
