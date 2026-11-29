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
        JSON.stringify({ error: 'Only admins and owners can suspend users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const isOwner = requestorRoles.some((r) => r.role === 'owner');
    const rl = await checkRateLimit(supabaseAdmin, user.id, 'suspend-user', 20, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    let body: { userId?: unknown; reason?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON request body' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const reason = typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : 'No reason provided';

    if (!userId || !UUID_REGEX.test(userId)) {
      return new Response(
        JSON.stringify({ error: 'Valid user ID is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    if (userId === user.id) {
      return new Response(
        JSON.stringify({ error: 'You cannot suspend your own account' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const { data: targetUserRoles, error: targetRoleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', userId);

    if (targetRoleError) {
      return new Response(
        JSON.stringify({ error: 'Failed to verify target user permissions' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const targetIsOwner = targetUserRoles?.some((r) => r.role === 'owner');
    const targetIsAdmin = targetUserRoles?.some((r) => r.role === 'admin');

    if (targetIsOwner) {
      return new Response(
        JSON.stringify({ error: 'Cannot suspend an owner account' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }
    if (targetIsAdmin && !isOwner) {
      return new Response(
        JSON.stringify({ error: 'Only owners can suspend admin accounts' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const { data: existingSuspension, error: existingErr } = await supabaseAdmin
      .from('suspended_users')
      .select('id')
      .eq('user_id', userId)
      .maybeSingle();

    if (existingErr) {
      return new Response(
        JSON.stringify({ error: 'Failed to verify suspension state' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }
    if (existingSuspension) {
      return new Response(
        JSON.stringify({ error: 'User is already suspended' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const { error: suspendError } = await supabaseAdmin
      .from('suspended_users')
      .insert({
        user_id: userId,
        suspended_by: user.id,
        reason,
      });

    if (suspendError) {
      console.error('Error suspending user:', suspendError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to suspend user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // Revoke Auth sessions & neutralize any pending impersonation tokens
    await Promise.all([
      supabaseAdmin.auth.admin.updateUserById(userId, { ban_duration: '876000h' }),
      supabaseAdmin.from('impersonations').update({ used: true }).eq('admin_id', userId).eq('used', false),
      supabaseAdmin.from('impersonations').update({ used: true }).eq('target_user_id', userId).eq('used', false),
    ]);

    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: user.id,
      target_user_id: userId,
      action: 'suspend_user',
      after_snapshot: { suspended: true, reason },
      ip_address: getTrustedClientIp(req),
      user_agent: req.headers.get('user-agent'),
    });
    if (auditErr) {
      console.error('Error logging suspension audit:', auditErr.message);
    }

    return new Response(
      JSON.stringify({ success: true, message: 'User suspended successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in suspend-user:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
