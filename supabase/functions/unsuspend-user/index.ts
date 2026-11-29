import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get('origin'));
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 405 }
    );
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Authorization required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { persistSession: false } }
    );

    const token = authHeader.replace('Bearer ', '').trim();
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user || !user.email_confirmed_at) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    const { data: suspendedActor, error: suspErr } = await supabaseAdmin
      .from('suspended_users')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (suspErr || suspendedActor) {
      return new Response(
        JSON.stringify({ error: 'Account is not active' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleCheckError || !requestorRoles || requestorRoles.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Only admins and owners can unsuspend users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const isOwner = requestorRoles.some((r) => r.role === 'owner');
    const rl = await checkRateLimit(supabaseAdmin, user.id, 'unsuspend-user', 20, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    let body: { userId?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON request body' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    if (!userId || !UUID_REGEX.test(userId)) {
      return new Response(
        JSON.stringify({ error: 'Valid user ID is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const { data: targetUserRoles, error: targetRoleErr } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', userId);

    if (targetRoleErr) {
      return new Response(
        JSON.stringify({ error: 'Failed to verify target user permissions' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const targetIsAdminOrOwner = targetUserRoles?.some((r) => r.role === 'admin' || r.role === 'owner');
    if (targetIsAdminOrOwner && !isOwner) {
      return new Response(
        JSON.stringify({ error: 'Only owners can unsuspend administrator accounts' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const { data: deletedRows, error: unsuspendError } = await supabaseAdmin
      .from('suspended_users')
      .delete()
      .eq('user_id', userId)
      .select('id');

    if (unsuspendError) {
      console.error('Error unsuspending user:', unsuspendError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to unsuspend user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (!deletedRows || deletedRows.length === 0) {
      return new Response(
        JSON.stringify({ error: 'User is not currently suspended' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      );
    }

    await supabaseAdmin.auth.admin.updateUserById(userId, { ban_duration: 'none' });

    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: user.id,
      target_user_id: userId,
      action: 'unsuspend_user',
      after_snapshot: { suspended: false },
      ip_address: getTrustedClientIp(req),
      user_agent: req.headers.get('user-agent'),
    });
    if (auditErr) {
      console.error('Error logging unsuspension audit:', auditErr.message);
    }

    return new Response(
      JSON.stringify({ success: true, message: 'User unsuspended successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in unsuspend-user:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
