import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.75.1';
import { corsHeadersFor } from '../_shared/cors.ts';
import { readAdminJson, requestFailure, RequestError, validUserId } from '../_shared/admin-request.ts';


Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' } });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      throw new RequestError(401, 'No authorization header');
    }

    const token = authHeader.replace('Bearer ', '');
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
    
    if (authError || !user || !user.email_confirmed_at) {
      console.error('Auth error:');
      throw new RequestError(401, 'Unauthorized');
    }

    // Check if the requesting user is an owner
    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .eq('role', 'owner');

    if (roleCheckError || !requestorRoles || requestorRoles.length === 0) {
      console.error('Permission denied: User is not an owner');
      throw new RequestError(403, 'Only owners can delete users');
    }

    const actorSuspension = await supabaseAdmin.from('suspended_users').select('user_id').eq('user_id',user.id).maybeSingle();
    if (actorSuspension.error || actorSuspension.data) return new Response(JSON.stringify({error:'Access denied'}),{status:403,headers:{...corsHeaders,'Content-Type':'application/json'}});
    // Get the request body
    const { userId } = await readAdminJson<{ userId: unknown }>(req);


    if (!validUserId(userId)) {
      throw new RequestError(400, 'User ID is required');
    }

    // Prevent users from deleting themselves
    if (userId === user.id) {
      throw new RequestError(400, 'You cannot delete your own account');
    }

    // Check if the user being deleted is an owner
    const { data: targetUserRoles, error: targetRoleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', userId)
      .eq('role', 'owner');

    if (targetRoleError || (targetUserRoles && targetUserRoles.length > 0)) {
      throw new RequestError(403, 'Cannot delete another owner account');
    }


    // Get user details before deletion for audit log
    const { data: targetUser } = await supabaseAdmin.auth.admin.getUserById(userId);
    const { data: targetRoles } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', userId);

    // Log audit trail before deletion
    const { error: auditError } = await supabaseAdmin
      .from('audit_log')
      .insert({
        user_id: user.id,
        target_user_id: userId,
        action: 'user_deleted',
        before_snapshot: {
          email: targetUser?.user?.email,
          roles: targetRoles?.map(r => r.role) || [],
          deleted_at: new Date().toISOString(),
        },
        ip_address: req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip'),
        user_agent: req.headers.get('user-agent'),
      });

    if (auditError) {
      console.error('Error logging audit trail');
      throw new Error('Audit write failed');
    }

    // Send notification email before deletion
    if (targetUser?.user?.email) {
      try {
        await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-notification`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': authHeader,
          },
          body: JSON.stringify({
            to: targetUser.user.email,
            type: 'deletion',
          }),
        });
      } catch (notifError) {
        console.error('Error sending notification:');
        // Don't fail the deletion if notification fails
      }
    }

    // Delete the user using admin API
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);

    if (deleteError) {
      console.error('Error deleting user:');
      throw deleteError;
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
    console.error('delete-user: request failed');
    return requestFailure(error, corsHeaders);
  }
});
