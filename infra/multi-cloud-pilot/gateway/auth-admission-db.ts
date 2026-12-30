// Server-only adapter. Provision distinct restricted role sessions after review;
// the migration deliberately creates NOLOGIN roles and no runtime credentials.
import type {Connect} from "./database.ts";
import type {AuthProvider} from "../routing.ts";
type Role="zertainity_auth_probe"|"zertainity_auth_admission"|"zertainity_auth_monitor";
type Operation="student-signup"|"institution"|"linked-recovery";
type Observation={provider:AuthProvider;state:"healthy"|"degraded"|"down"|"quota-exhausted";observedAtMs:number;quotaAtMs:number;latencyMs:number;quotaBps:number};
const roles:readonly Role[]=["zertainity_auth_probe","zertainity_auth_admission","zertainity_auth_monitor"];
const providers:readonly AuthProvider[]=["supabase","firebase","workos"];
const SQL={
  role:"select current_user as role, has_schema_privilege(current_user,'auth','USAGE') as auth_access, has_schema_privilege(current_user,'storage','USAGE') as storage_access, has_table_privilege(current_user,'zertainity_auth_pilot.admission_policy','UPDATE') as policy_write, has_table_privilege(current_user,'zertainity_auth_pilot.admission_health','SELECT') as direct_health, has_table_privilege(current_user,'zertainity_auth_pilot.admission_counts','INSERT') as direct_count, has_function_privilege(current_user,'zertainity_auth_pilot.publish_admission_health(text,text,timestamptz,timestamptz,integer,integer)','EXECUTE') as can_publish, has_function_privilege(current_user,'zertainity_auth_pilot.reserve_auth_admission(text,text)','EXECUTE') as can_reserve, has_function_privilege(current_user,'zertainity_auth_pilot.auth_admission_snapshot()','EXECUTE') as can_read",
  publish:"select zertainity_auth_pilot.publish_admission_health($1::text,$2::text,$3::timestamptz,$4::timestamptz,$5::integer,$6::integer) as ok",
  reserve:"select zertainity_auth_pilot.reserve_auth_admission($1::text,$2::text) as ok",
  snapshot:"select * from zertainity_auth_pilot.auth_admission_snapshot()",
};
export function makeAuthAdmissionDatabase(connect:Connect,role:Role){
  if(!roles.includes(role))throw new Error("Restricted admission role required");
  async function query(sql:string,args:string[]=[]){
    const c=connect();
    try{
      await c.connect();
      const identity=(await c.query(SQL.role)).rows;
      const p=identity[0];
      if(identity.length!==1||p?.role!==role||["auth_access","storage_access","policy_write","direct_health","direct_count"].some(k=>p[k]!==false)||
        p.can_publish!==(role==="zertainity_auth_probe")||p.can_reserve!==(role==="zertainity_auth_admission")||p.can_read!==(role!=="zertainity_auth_probe"))
        throw new Error("Unexpected admission database privileges");
      return (await c.query(sql,args)).rows;
    }finally{await c.end().catch(()=>undefined);}
  }
  const yes=(rows:Record<string,unknown>[])=>rows.length===1&&rows[0]?.ok===true;
  return {
    readSnapshot: async()=>{
      if(role==="zertainity_auth_probe")return null;
      try{return await query(SQL.snapshot);}catch{return null;}
    },
    reserve: async(provider:AuthProvider,operation:Operation)=>{
      if(role!=="zertainity_auth_admission"||!providers.includes(provider)||!["student-signup","institution","linked-recovery"].includes(operation))return false;
      try{return yes(await query(SQL.reserve,[provider,operation]));}catch{return false;}
    },
    publish:async(o:Observation)=>{
      if(role!=="zertainity_auth_probe"||!o||!providers.includes(o.provider)||!["healthy","degraded","down","quota-exhausted"].includes(o.state)||
        !Number.isSafeInteger(o.observedAtMs)||!Number.isSafeInteger(o.quotaAtMs)||
        !Number.isInteger(o.latencyMs)||o.latencyMs<0||o.latencyMs>60000||!Number.isInteger(o.quotaBps)||o.quotaBps<0||o.quotaBps>10000)return false;
      try{return yes(await query(SQL.publish,[o.provider,o.state,new Date(o.observedAtMs).toISOString(),new Date(o.quotaAtMs).toISOString(),String(o.latencyMs),String(o.quotaBps)]));}catch{return false;}
    }
  };
}
