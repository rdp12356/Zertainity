import { Client } from "pg";
import type { LinkWriter } from "../link-gateway.ts";

export type HyperdriveBinding = { connectionString: string };
const EXPECTED_ROLE = "zertainity_workos_gateway";
const EXPECTED_CLIENT = "client_01MASPQZ98FNZNXQ5S989QH13M";
const LINK_SQL = "select zertainity_identity.gateway_link($1::text,$2::uuid) as linked";
const ACCESS_SQL = `select current_user as role,
  has_function_privilege(current_user,'zertainity_identity.gateway_link(text,uuid)','EXECUTE') as can_link,
  has_table_privilege(current_user,'zertainity_identity.identity_links','SELECT') as can_read,
  has_table_privilege(current_user,'zertainity_identity.identity_links','INSERT') as can_insert,
  has_schema_privilege(current_user,'auth','USAGE') as auth_access,
  has_schema_privilege(current_user,'storage','USAGE') as storage_access`;

type QueryResult = { rows: Record<string, unknown>[] };
export type Connection = {
  connect(): Promise<void>;
  query(sql: string, parameters?: string[]): Promise<QueryResult>;
  end(): Promise<void>;
};
type Connect = (binding: HyperdriveBinding) => Connection;

const connectPg: Connect = binding => {
  const client = new Client({ connectionString: binding.connectionString,
    connectionTimeoutMillis: 5000, query_timeout: 5000, statement_timeout: 5000 });
  return { connect: () => client.connect(), query: (sql, parameters) => client.query(sql, parameters), end: () => client.end() };
};

async function withConnection<T>(binding: HyperdriveBinding, connect: Connect, fn: (client: Connection) => Promise<T>): Promise<T> {
  if (!binding?.connectionString) throw new Error("Missing staging Hyperdrive binding");
  const client = connect(binding);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    // Connection teardown must run on every path, including timeouts.
    await client.end().catch(() => undefined);
  }
}

// No route exposes this writer directly. It is consumed by the dual-proof
// gateway only after both providers have verified their respective identities.
export function makeLinkWriter(binding: HyperdriveBinding, connect: Connect = connectPg): LinkWriter {
  return async link => {
    if (link.clientId !== EXPECTED_CLIENT) return false;
    return withConnection(binding, connect, async client => {
      const result = await client.query(LINK_SQL, [link.workosSubject, link.legacyUserId]);
      return result.rows.length === 1 && result.rows[0].linked === true;
    });
  };
}

// Denial-only integration probe: no existing account is read, and no link can
// be created for the random, unapproved legacy UUID.
export async function probeGateway(binding: HyperdriveBinding, connect: Connect = connectPg): Promise<boolean> {
  return withConnection(binding, connect, async client => {
    const { rows } = await client.query(ACCESS_SQL);
    const p = rows[0];
    if (rows.length !== 1 || p?.role !== EXPECTED_ROLE || p.can_link !== true ||
      p.can_read !== false || p.can_insert !== false || p.auth_access !== false || p.storage_access !== false) return false;
    const denied = await client.query(LINK_SQL, ["user_diagnostic" + crypto.randomUUID().replaceAll("-", ""), crypto.randomUUID()]);
    return denied.rows.length === 1 && denied.rows[0].linked === false;
  });
}
