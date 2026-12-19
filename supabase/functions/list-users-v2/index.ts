import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';

Deno.serve(async (req: Request) => {
  const headers = { ...corsHeadersFor(req.headers.get("origin")), "Content-Type": "application/json", "Cache-Control": "no-store" };
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { headers, status });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return reply({ error: "Authentication required" }, 401);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    const { data: { user }, error } = await admin.auth.getUser(auth.slice(7));
    if (error || !user?.email_confirmed_at) return reply({ error: "Verified authentication required" }, 401);
    const roles = await admin.from("user_roles").select("role").eq("user_id", user.id).in("role", ["admin","owner"]).limit(1);
    if (roles.error || !roles.data?.length) return reply({ error: "Administrator access required" }, 403);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Invalid request" }, 400);
    const search = body.search ?? "";
    const role = body.role ?? "all";
    const status = body.status ?? "all";
    const cursor = body.cursor ?? null;
    if (typeof search !== "string" || search.length > 120 || (search.trim().length > 0 && search.trim().length < 3) ||
        !["all","owner","admin","manager","editor","user"].includes(role) ||
        !["all","active","invited","unverified","suspended"].includes(status) ||
        (cursor !== null && (typeof cursor.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor.id) ||
          typeof cursor.created_at !== "string" || !Number.isFinite(Date.parse(cursor.created_at))))) {
      return reply({ error: "Invalid directory filter" }, 400);
    }
    const result = await admin.rpc("admin_directory_page", {
      p_actor: user.id, p_search: search.trim(), p_role: role, p_status: status,
      p_before_time: cursor?.created_at ?? null, p_before_id: cursor?.id ?? null,
    });
    if (result.error) return reply({ error: "Directory unavailable" }, result.error.code === "42501" ? 403 : 500);
    return reply(result.data);
  } catch { return reply({ error: "Directory unavailable" }, 500); }
});
