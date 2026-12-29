import type { ChallengeDatabase } from "../challenge-store.ts";
type Row = Record<string, unknown>;
export type Connection = {
  connect(): Promise<void>;
  query(sql: string, args?: string[]): Promise<{rows: Row[]}>;
  end(): Promise<void>;
};
export type Connect = () => Connection;
type Link = {provider:"firebase"|"workos"; issuer:string; subject:string; canonicalId:string; sessionId:string};
const SQL = {
  disconnect: "select zertainity_auth_pilot.gateway_disconnect($1::text,$2::uuid,$3::uuid) as ok",
  rate: "select zertainity_auth_pilot.gateway_rate_limit($1::text,$2::text) as ok",
  link: "select zertainity_auth_pilot.gateway_link($1::text,$2::text,$3::text,$4::uuid,$5::uuid) as ok",
  start: "select zertainity_auth_pilot.gateway_start($1::text,$2::text,$3::text,$4::uuid,$5::uuid) as ok",
  consume: "select * from zertainity_auth_pilot.gateway_consume($1::text,$2::text)",
  session: "select * from zertainity_auth_pilot.gateway_session($1::uuid,$2::uuid)",
  role: "select current_user as role, has_schema_privilege(current_user,'auth','USAGE') as auth_access, has_schema_privilege(current_user,'storage','USAGE') as storage_access, has_table_privilege(current_user,'zertainity_auth_pilot.approvals','SELECT') as approval_read, has_table_privilege(current_user,'zertainity_auth_pilot.links','INSERT') as direct_link, has_table_privilege(current_user,'zertainity_auth_pilot.challenges','UPDATE') as direct_challenge, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_link(text,text,text,uuid,uuid)','EXECUTE') as can_link, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_link(text,text,text,uuid)','EXECUTE') as legacy_link, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_session(uuid,uuid)','EXECUTE') as can_session, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_start(text,text,text,uuid,uuid)','EXECUTE') as can_start, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_consume(text,text)','EXECUTE') as can_consume, has_function_privilege(current_user,'zertainity_auth_pilot.link_approved_identity(text,text,text,uuid)','EXECUTE') as direct_function, has_table_privilege(current_user,'zertainity_auth_pilot.link_rate_windows','SELECT') as direct_rate, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_rate_limit(text,text)','EXECUTE') as can_rate, has_table_privilege(current_user,'zertainity_auth_pilot.approvals','DELETE') as direct_disconnect, has_table_privilege(current_user,'zertainity_auth_pilot.reconnect_blocks','SELECT') as direct_reconnect, has_function_privilege(current_user,'zertainity_auth_pilot.gateway_disconnect(text,uuid,uuid)','EXECUTE') as can_disconnect"
};
export function makeDatabase(connect: Connect) {
  async function query(sql:string, args:string[] = []): Promise<Row[]> {
    const conn = connect();
    try {
      await conn.connect();
      return (await conn.query(sql,args)).rows;
    } finally {
      await conn.end().catch(()=>undefined);
    }
  }
  async function boolean(sql:string,args:string[]) {
    const rows = await query(sql,args);
    return rows.length === 1 && rows[0]?.ok === true;
  }
  const challenges: ChallengeDatabase = {
    create: (state,binding,provider,canonical,session) => boolean(SQL.start,[state,binding,provider,canonical,session]),
    consume: async (state,binding) => {
      const rows=await query(SQL.consume,[state,binding]);
      if(rows.length!==1) return [];
      return rows.flatMap(row =>
      (row.provider === "firebase" || row.provider === "workos") &&
      typeof row.canonical_id === "string" && typeof row.session_id === "string" &&
      (typeof row.started_at === "string" || row.started_at instanceof Date) &&
      (typeof row.expires_at === "string" || row.expires_at instanceof Date)
      ? [{provider:row.provider,canonical_id:row.canonical_id,session_id:row.session_id,started_at:row.started_at,expires_at:row.expires_at}] : []
      );
    }
  };
  return {
    challenges,
    disconnect: (provider:"firebase"|"workos",canonicalId:string,sessionId:string) => boolean(SQL.disconnect,[provider,canonicalId,sessionId]),
    reserveLinkRate: (scope:"link-start"|"link-complete",key:string) => boolean(SQL.rate,[scope,key]),
    // Exact, function-only current session and eligibility lookup.
    lookupSession: async (sessionId:string,userId:string) => {
      const rows=await query(SQL.session,[sessionId,userId]);
      const row=rows[0];
      if(rows.length!==1 || row?.active!==true || row.privileged!==false || !(typeof row.created_at==="string" || row.created_at instanceof Date)) return null;
      const createdAtMs=new Date(row.created_at).getTime();
      if(!Number.isFinite(createdAtMs))return null;
      return {active:true,privileged:false,createdAtMs};
    },
    link: (link:Link) => boolean(SQL.link,[link.provider,link.issuer,link.subject,link.canonicalId,link.sessionId]),
    // Fixed denial-only check. No real user identifier, no data returned.
    probe: async () => {
      const rows=await query(SQL.role), p=rows[0];
      if(rows.length!==1 || p.role!=="zertainity_auth_gateway" || ["auth_access","storage_access","approval_read","direct_link","direct_challenge","direct_function","legacy_link","direct_rate","direct_disconnect","direct_reconnect"].some(k=>p[k]!==false) || ["can_link","can_start","can_consume","can_session","can_rate","can_disconnect"].some(k=>p[k]!==true)) return false;
      const denied=await query(SQL.link,["firebase","https://securetoken.google.com/zertainity-staging","probe-"+crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()]);
      return denied.length===1 && denied[0]?.ok===false;
    }
  };
}
