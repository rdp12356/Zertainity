import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sha256Hex(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 405,
    });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Authorization required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      });
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { persistSession: false } }
    );

    const token = authHeader.replace('Bearer ', '').trim();
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid auth token' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      });
    }

    if (!user.email_confirmed_at) {
      return new Response(JSON.stringify({ error: 'Confirmed email required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    const { data: suspendedActor, error: suspErr } = await supabaseAdmin
      .from('suspended_users')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (suspErr || suspendedActor) {
      return new Response(JSON.stringify({ error: 'Account is not active' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    const { data: roles, error: rolesError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (rolesError) {
      return new Response(JSON.stringify({ error: 'Failed to verify roles' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }
    if (!roles || roles.length === 0) {
      return new Response(JSON.stringify({ error: 'Not authorized' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    let body: { targetUserId?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON request body' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const targetUserId = typeof body?.targetUserId === 'string' ? body.targetUserId.trim() : '';
    if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
      return new Response(JSON.stringify({ error: 'Valid targetUserId required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    if (targetUserId === user.id) {
      return new Response(JSON.stringify({ error: 'Cannot impersonate your own account' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'create-impersonation', 10, 300);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: rl.statusCode,
      });
    }

    // Disallow impersonating privileged owner/admin accounts or missing users
    const { data: targetRoles, error: targetRoleErr } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', targetUserId)
      .in('role', ['admin', 'owner']);

    if (targetRoleErr) {
      return new Response(JSON.stringify({ error: 'Failed to verify target roles' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }
    if (targetRoles && targetRoles.length > 0) {
      return new Response(JSON.stringify({ error: 'Cannot impersonate administrator or owner accounts' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    const rawToken = crypto.randomUUID();
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const { error: insertErr } = await supabaseAdmin
      .from('impersonations')
      .insert({ token: tokenHash, admin_id: user.id, target_user_id: targetUserId, expires_at: expiresAt });

    if (insertErr) {
      console.error('Insert impersonation error:', insertErr.message);
      return new Response(JSON.stringify({ error: 'Failed to create impersonation token' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }

    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: user.id,
      target_user_id: targetUserId,
      action: 'impersonation_created',
      after_snapshot: { expires_at: expiresAt },
      ip_address: getTrustedClientIp(req),
      user_agent: req.headers.get('user-agent'),
    });
    if (auditErr) {
      console.error('Failed to log impersonation creation:', auditErr.message);
    }

    return new Response(JSON.stringify({ token: rawToken, expires_at: expiresAt }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  } catch (error) {
    console.error('Unexpected error in create-impersonation:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
});
