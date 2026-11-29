import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { corsHeadersFor } from "../_shared/cors.ts";
import { checkRateLimit } from "../_shared/rate-limit.ts";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const headers = {
    ...corsHeadersFor(req.headers.get("origin")),
    "Content-Type": "application/json",
  };
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers,
    });
  }

  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "Authentication required" }), {
      status: 401,
      headers,
    });
  }

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } }
    );

    const token = authorization.slice(7).trim();
    const {
      data: { user },
      error: authError,
    } = await admin.auth.getUser(token);

    if (authError || !user || !user.email_confirmed_at) {
      return new Response(
        JSON.stringify({ error: "Verified admin session required" }),
        { status: 401, headers }
      );
    }

    const { data: suspendedActor, error: suspErr } = await admin
      .from("suspended_users")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (suspErr || suspendedActor) {
      return new Response(
        JSON.stringify({ error: "Account is not active" }),
        { status: 403, headers }
      );
    }

    const { data: roles, error: roleError } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .in("role", ["admin", "owner"])
      .limit(1);

    if (roleError) {
      console.error("Role verification failed in update-user-profile:", roleError);
      return new Response(
        JSON.stringify({ error: "Unable to verify permissions" }),
        { status: 500, headers }
      );
    }
    if (!roles?.length) {
      return new Response(
        JSON.stringify({ error: "Administrator access required" }),
        { status: 403, headers }
      );
    }

    // Fail-closed distributed rate limit: max 20 profile updates per 5 minutes per admin
    const rl = await checkRateLimit(admin, user.id, "update-user-profile", 20, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? "Too many requests" }),
        { status: rl.statusCode, headers }
      );
    }

    const rawBodyText = await req.text();
    if (new TextEncoder().encode(rawBodyText).length > 8192) {
      return new Response(JSON.stringify({ error: "Request too large" }), {
        status: 413,
        headers,
      });
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBodyText);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers,
      });
    }

    // Extract only explicitly allow-listed profile fields (actor is bound strictly to verified JWT user.id)
    const { targetUserId, display_name, phone_number, location, bio } = body || {};
    const targetId = typeof targetUserId === "string" ? targetUserId.trim() : "";
    if (!UUID_REGEX.test(targetId)) {
      return new Response(JSON.stringify({ error: "Invalid target ID" }), {
        status: 400,
        headers,
      });
    }

    const fields = { display_name, phone_number, location, bio };
    for (const [key, value] of Object.entries(fields)) {
      if (
        value !== null &&
        value !== undefined &&
        (typeof value !== "string" || value.length > (key === "bio" ? 2000 : 200))
      ) {
        return new Response(JSON.stringify({ error: "Invalid profile field" }), {
          status: 400,
          headers,
        });
      }
    }

    const changes = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined)
    );
    if (!Object.keys(changes).length) {
      return new Response(JSON.stringify({ error: "No fields to update" }), {
        status: 400,
        headers,
      });
    }

    const { data: updated, error: updateError } = await admin.rpc(
      "admin_update_profile_audited",
      {
        p_actor_user_id: user.id,
        p_target_user_id: targetId,
        p_changes: changes,
      }
    );

    if (updateError || updated !== true) {
      console.error("Atomic profile update failed:", updateError?.message);
      const status = updateError?.code === "P0002" ? 404 : updateError?.code === "42501" ? 403 : 500;
      const errMsg = status === 404 ? "Profile not found" : status === 403 ? "Insufficient privileges" : "Unable to update profile";
      return new Response(
        JSON.stringify({ error: errMsg }),
        { status, headers }
      );
    }

    return new Response(JSON.stringify({ success: true, updated: 1 }), {
      status: 200,
      headers,
    });
  } catch (error) {
    console.error("Update user profile failed:", error);
    return new Response(JSON.stringify({ error: "Unable to update profile" }), {
      status: 500,
      headers,
    });
  }
});
