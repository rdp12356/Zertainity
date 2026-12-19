import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'
import { corsHeadersFor } from '../_shared/cors.ts';


Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Authorization required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    
    if (userError || !user || !user.email_confirmed_at) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    // Check if the requesting user is an admin or owner
    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleCheckError || !requestorRoles || requestorRoles.length === 0) {
      console.error('Permission denied: User is not an admin or owner');
      return new Response(
        JSON.stringify({ error: 'Only admins and owners can unsuspend users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const actorSuspension = await supabaseAdmin.from('suspended_users').select('user_id').eq('user_id',user.id).maybeSingle();
    if (actorSuspension.error || actorSuspension.data) return new Response(JSON.stringify({error:'Access denied'}),{status:403,headers:{...corsHeaders,'Content-Type':'application/json'}});
    const { userId } = await req.json();

    if (!userId) {
      return new Response(
        JSON.stringify({ error: 'User ID is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const targetRoles = await supabaseAdmin.from('user_roles').select('role').eq('user_id',userId);
    if (targetRoles.error || userId === user.id || targetRoles.data?.some(r=>r.role==='owner') ||
        (targetRoles.data?.some(r=>r.role==='admin') && !requestorRoles.some(r=>r.role==='owner')))
      return new Response(JSON.stringify({error:'Protected account'}),{status:403,headers:{...corsHeaders,'Content-Type':'application/json'}});


    // Delete suspension record
    const { error: unsuspendError } = await supabaseAdmin
      .from('suspended_users')
      .delete()
      .eq('user_id', userId);

    if (unsuspendError) {
      console.error('Error unsuspending user:', unsuspendError);
      return new Response(
        JSON.stringify({ error: 'Failed to unsuspend user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // Log to audit trail
    await supabaseAdmin.from('audit_log').insert({
      user_id: user.id,
      target_user_id: userId,
      action: 'unsuspend_user',
      after_snapshot: { suspended: false }
    });

    console.log('User unsuspended successfully');

    return new Response(
      JSON.stringify({ success: true, message: 'User unsuspended successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
})
