import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.75.1';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  // Handle CORS preflight requests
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
      {
        auth: {
          persistSession: false,
        },
      }
    );

    // Verify the user is authenticated and get their info
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      console.error('Auth error:', authError);
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    // Check if the requesting user is an owner
    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .eq('role', 'owner');

    if (roleCheckError) {
      console.error('Role check failed:', roleCheckError);
      return new Response(
        JSON.stringify({ error: 'Failed to verify permissions' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (!requestorRoles || requestorRoles.length === 0) {
      console.error('Permission denied: User is not an owner');
      return new Response(
        JSON.stringify({ error: 'Only owners can delete users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    // Distributed rate limit (fail-closed): max 10 admin user deletions per 5 minutes
    const rl = await checkRateLimit(supabaseAdmin, user.id, 'delete-user', 10, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    // Get the request body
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
        JSON.stringify({ error: 'Valid User ID is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Prevent users from deleting themselves
    if (userId === user.id) {
      return new Response(
        JSON.stringify({ error: 'You cannot delete your own account' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Check if the user being deleted is an owner
    const { data: targetUserRoles, error: targetRoleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', userId)
      .eq('role', 'owner');

    if (targetRoleError) {
      console.error('Target role lookup failed:', targetRoleError);
      return new Response(
        JSON.stringify({ error: 'Failed to verify target user permissions' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (targetUserRoles && targetUserRoles.length > 0) {
      return new Response(
        JSON.stringify({ error: 'Cannot delete another owner account' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    // Invalidate ALL unused impersonation tokens targeting or issued by this user
    // BEFORE deleting auth.users (fail closed so stale tokens can never survive deletion)
    const [{ error: targetImpErr }, { error: adminImpErr }] = await Promise.all([
      supabaseAdmin
        .from('impersonations')
        .update({ used: true })
        .eq('target_user_id', userId)
        .eq('used', false),
      supabaseAdmin
        .from('impersonations')
        .update({ used: true })
        .eq('admin_id', userId)
        .eq('used', false),
    ]);

    if (targetImpErr || adminImpErr) {
      console.error('Failed to invalidate impersonation tokens before user deletion:', {
        targetImpErr,
        adminImpErr,
      });
      return new Response(
        JSON.stringify({ error: 'Failed to invalidate active impersonation sessions' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // Get target details before deletion (also verifies existence)
    const { data: targetUser, error: targetLookupErr } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (targetLookupErr || !targetUser?.user) {
      return new Response(
        JSON.stringify({ error: 'Target user not found' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      );
    }
    const [{ data: targetRoles }, { data: sharedRows }, { data: analysisRows }] = await Promise.all([
      supabaseAdmin.from('user_roles').select('role').eq('user_id', userId),
      supabaseAdmin.from('shared_results').select('id').eq('user_id', userId),
      supabaseAdmin.from('analysis_results').select('id').eq('user_id', userId),
    ]);
    const sharedIds = (sharedRows ?? []).map((r: { id: string }) => r.id);
    const analysisIds = (analysisRows ?? []).map((r: { id: string }) => r.id);

    // Delete Auth user FIRST so audit & email are only emitted after deletion succeeds
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (deleteError) {
      console.error('Error deleting user:', deleteError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to delete user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // Best-effort cleanup of SET NULL / orphaned log rows
    for (let i = 0; i < sharedIds.length; i += 100) {
      await supabaseAdmin.from('shared_results').delete().in('id', sharedIds.slice(i, i + 100));
    }
    for (let i = 0; i < analysisIds.length; i += 100) {
      await supabaseAdmin.from('analysis_results').delete().in('id', analysisIds.slice(i, i + 100));
    }
    await supabaseAdmin.from('user_activity_log').delete().eq('user_id', userId);

    const { error: auditError } = await supabaseAdmin
      .from('audit_log')
      .insert({
        user_id: user.id,
        target_user_id: null,
        action: 'user_deleted',
        before_snapshot: {
          deleted_user_id: userId,
          email: targetUser.user.email,
          roles: targetRoles?.map((r) => r.role) || [],
          deleted_at: new Date().toISOString(),
        },
        ip_address: getTrustedClientIp(req),
        user_agent: req.headers.get('user-agent'),
      });

    if (auditError) {
      console.error('Error logging audit trail:', auditError.message);
    }

    // Send notification email only after confirmed deletion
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
            subject: 'Account Deletion Notice',
            type: 'deletion',
          }),
        });
      } catch (notifError) {
        console.error('Error sending deletion notification:', notifError);
      }
    }

    console.log('User deleted successfully');

    return new Response(
      JSON.stringify({ success: true, message: 'User deleted successfully' }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );
  } catch (error) {
    console.error('Error in delete-user function:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      }
    );
  }
});
