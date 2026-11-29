import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.75.1';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES = ['user', 'editor', 'manager', 'admin', 'owner'] as const;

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

    const token = authHeader.replace('Bearer ', '').trim();
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { persistSession: false } }
    );

    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    if (!user.email_confirmed_at) {
      return new Response(
        JSON.stringify({ error: 'Confirmed email required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const { data: suspendedRow, error: suspErr } = await supabaseAdmin
      .from('suspended_users')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (suspErr || suspendedRow) {
      return new Response(
        JSON.stringify({ error: 'Account is not active' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .eq('role', 'owner');

    if (roleCheckError) {
      console.error('Role check failed:', roleCheckError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to verify permissions' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (!requestorRoles || requestorRoles.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Only owners can update user roles' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'update-user-role', 20, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    let body: { userId?: unknown; newRole?: unknown; oldRole?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON request body' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const newRole = typeof body?.newRole === 'string' ? body.newRole.trim() : '';
    const oldRole = typeof body?.oldRole === 'string' ? body.oldRole.trim() : '';

    if (!userId || !UUID_REGEX.test(userId) || !newRole) {
      return new Response(
        JSON.stringify({ error: 'Valid user ID and new role are required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    if (
      !VALID_ROLES.includes(newRole as (typeof VALID_ROLES)[number]) ||
      (oldRole && !VALID_ROLES.includes(oldRole as (typeof VALID_ROLES)[number]))
    ) {
      return new Response(
        JSON.stringify({ error: 'Invalid role specified' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    if (userId === user.id) {
      return new Response(
        JSON.stringify({ error: 'You cannot change your own role' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const { data: targetUser, error: targetLookupError } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (targetLookupError || !targetUser?.user) {
      return new Response(
        JSON.stringify({ error: 'Target user not found' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      );
    }

    // Use atomic transactional RPC when available, preventing multi-role stacking and torn writes
    const previousRole = oldRole || 'user';
    const { error: rpcError } = await supabaseAdmin.rpc('owner_replace_user_role', {
      p_actor_user_id: user.id,
      p_target_user_id: userId,
      p_previous_role: previousRole,
      p_next_role: newRole,
    });

    if (rpcError) {
      console.error('Error in owner_replace_user_role RPC:', rpcError.message);
      const status = rpcError.code === 'P0002' ? 409 : 500;
      const msg = status === 409 ? 'Stale previous role; reload before retrying' : 'Unable to update user role';
      return new Response(
        JSON.stringify({ error: msg }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status }
      );
    }

    // Audit metadata enrichment (best-effort IP/User-Agent record alongside atomic role_changed event)
    const { error: auditError } = await supabaseAdmin
      .from('audit_log')
      .insert({
        user_id: user.id,
        target_user_id: userId,
        action: 'role_changed',
        before_snapshot: oldRole ? { role: oldRole } : null,
        after_snapshot: { role: newRole },
        ip_address: getTrustedClientIp(req),
        user_agent: req.headers.get('user-agent'),
      });
    if (auditError) {
      console.error('Error logging IP metadata for role change:', auditError.message);
    }

    if (targetUser.user.email) {
      try {
        await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-notification`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': authHeader,
          },
          body: JSON.stringify({
            to: targetUser.user.email,
            subject: 'Your role on Zertainity has been updated',
            type: 'role_change',
            data: { newRole, changedBy: user.email || 'the platform owner' },
          }),
        });
      } catch (notifError) {
        console.error('Error sending role-change notification:', notifError);
      }
    }

    return new Response(
      JSON.stringify({ success: true, message: 'Role updated successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Error in update-user-role function:', error);
    return new Response(
      JSON.stringify({ error: 'Unable to update user role' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
