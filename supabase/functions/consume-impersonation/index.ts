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

  const clientIp = getTrustedClientIp(req);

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

  const jwt = authHeader.replace('Bearer ', '').trim();
  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(jwt);
  if (authErr || !user) {
    return new Response(JSON.stringify({ error: 'Invalid authentication token' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 401,
    });
  }

  // Re-verify caller is currently an active non-suspended admin or owner
  const [{ data: actorRoles, error: roleErr }, { data: suspendedActor, error: suspErr }] = await Promise.all([
    supabaseAdmin.from('user_roles').select('role').eq('user_id', user.id).in('role', ['admin', 'owner']),
    supabaseAdmin.from('suspended_users').select('id').eq('user_id', user.id).maybeSingle(),
  ]);

  if (roleErr || suspErr || suspendedActor || !actorRoles || actorRoles.length === 0) {
    return new Response(JSON.stringify({ error: 'Active administrator privileges required' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 403,
    });
  }

  // Distributed rate limit (fail-closed): 20 requests per 5 minutes per admin
  const rl = await checkRateLimit(supabaseAdmin, `${user.id}:${clientIp}`, 'consume-impersonation', 20, 300);
  if (!rl.allowed) {
    return new Response(
      JSON.stringify({ error: rl.error ?? 'Too many requests' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
    );
  }

  try {
    let body: { token?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!rawToken || rawToken.length > 64) {
      return new Response(JSON.stringify({ error: 'token required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const tokenHash = await sha256Hex(rawToken);

    // Atomic one-time consume scoped to the issuing administrator (`admin_id = user.id`)
    const { data: consumed, error: updErr } = await supabaseAdmin
      .from('impersonations')
      .update({ used: true })
      .eq('token', tokenHash)
      .eq('admin_id', user.id)
      .eq('used', false)
      .gt('expires_at', new Date().toISOString())
      .select('id, admin_id, target_user_id');

    if (updErr) {
      console.error('Consume impersonation error:', updErr.message);
      return new Response(JSON.stringify({ error: 'Failed to lookup token' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }

    const row = consumed?.[0];
    if (!row) {
      return new Response(JSON.stringify({ error: 'Token invalid, already used, or expired' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const targetUserId = typeof row.target_user_id === 'string' ? row.target_user_id : '';
    const adminId = typeof row.admin_id === 'string' ? row.admin_id : '';
    if (!UUID_REGEX.test(targetUserId) || !UUID_REGEX.test(adminId)) {
      return new Response(JSON.stringify({ error: 'Token invalid, already used, or expired' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const { data: userProfile, error: profErr } = await supabaseAdmin
      .from('user_profiles')
      .select('id, display_name, avatar_url')
      .eq('id', targetUserId)
      .maybeSingle();

    if (profErr) {
      console.error('Error fetching user profile:', profErr.message);
      return new Response(JSON.stringify({ error: 'Unable to load impersonation target' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }

    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: adminId,
      action: 'impersonation_started',
      target_user_id: targetUserId,
      before_snapshot: null,
      after_snapshot: null,
      ip_address: clientIp,
      user_agent: req.headers.get('user-agent'),
    });
    if (auditErr) {
      console.error('Failed to write audit log:', auditErr.message);
    }

    return new Response(
      JSON.stringify({ target_user_id: targetUserId, profile: userProfile || null }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in consume-impersonation:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
});
