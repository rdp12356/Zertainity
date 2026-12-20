import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'
import { corsHeadersFor } from '../_shared/cors.ts';
import { readAdminJson, requestFailure } from '../_shared/admin-request.ts';


Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' } });

  try {
    // Get the authorization header
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Authorization required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    // Use service role client to verify the JWT and check admin/owner status
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    // Verify the JWT token
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    
    if (userError || !user || !user.email_confirmed_at) {
      console.error('Authentication failed:');
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    // Check if user is admin or owner
    const { data: userRoles, error: roleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleError || !userRoles || userRoles.length === 0) {
      console.error('Admin/Owner check failed:');
      return new Response(
        JSON.stringify({ error: 'Admin or Owner access required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const actorSuspension = await supabaseAdmin.from('suspended_users').select('user_id').eq('user_id', user.id).maybeSingle();
    if (actorSuspension.error || actorSuspension.data) return new Response(JSON.stringify({ error: 'Access denied' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    // Get email and role from request body
    const { email, role = 'user', profileData } = await readAdminJson<{ email?: string; role?: string; profileData?: { full_name?: string; [key: string]: unknown } }>(req);
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return new Response(
        JSON.stringify({ error: 'Email is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Validate role
    const validRoles = ['user', 'editor', 'manager', 'admin'];
    if (!validRoles.includes(role)) {
      return new Response(
        JSON.stringify({ error: 'Invalid role' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Only verified owners may invite administrators; owner accounts cannot be created here.
    if (['admin'].includes(role) && !userRoles.some((row) => row.role === 'owner')) {
      return new Response(JSON.stringify({ error: 'Only owners can invite privileged roles' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Exact lookup via the verified admin-only directory RPC; no unbounded auth-user scan.
    const existing = await supabaseAdmin.rpc('admin_directory_email_status', { p_actor:user.id,p_email:normalizedEmail });
    if (existing.error) return new Response(JSON.stringify({error:'Unable to verify invitation eligibility'}),{headers:{...corsHeaders,'Content-Type':'application/json'},status:existing.error.code==='42501'?403:500});
    if (existing.data) return new Response(JSON.stringify({error:existing.data==='invited'?'An invitation is already pending for this email':'An account with this email already exists'}),{headers:{...corsHeaders,'Content-Type':'application/json'},status:409});
    // Auth also enforces uniqueness during invite creation.
    const redirectTo = 'https://zertainity.in/auth';

    // Invite user using admin client
    const { data: inviteData, error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(
      normalizedEmail,
      {
        redirectTo: redirectTo,
      }
    );

    if (inviteError) {
      console.error('Error inviting user:');
      return new Response(
        JSON.stringify({ error: 'Invitation could not be sent. The address may already have an account.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: inviteError.status === 422 ? 409 : 500 }
      );
    }

    let roleAssigned = role === 'user';
    // Assign role to the invited user if it's not 'user'
    if (role !== 'user' && inviteData.user) {
      const { error: roleError } = await supabaseAdmin
        .from('user_roles')
        .insert({ user_id: inviteData.user.id, role: role });

      if (roleError) {
        console.error('Error assigning role:');
      } else { roleAssigned = true; }
    }

    // Create user profile if profile data is provided
    if (profileData && inviteData.user) {
      const profileInsert: any = {
        id: inviteData.user.id,
      };

      if (profileData.avatar_url) profileInsert.avatar_url = profileData.avatar_url;
      if (profileData.date_of_birth) profileInsert.date_of_birth = profileData.date_of_birth;
      if (profileData.phone_number) profileInsert.phone_number = profileData.phone_number;
      if (profileData.location) profileInsert.location = profileData.location;

      const { error: profileError } = await supabaseAdmin
        .from('user_profiles')
        .insert(profileInsert);

      if (profileError) {
        console.error('Error creating user profile:');
        // Don't fail the invitation, just log the error
      }
    }

    // Log audit trail
    const { error: auditError } = await supabaseAdmin
      .from('audit_log')
      .insert({
        user_id: user.id,
        target_user_id: inviteData.user?.id,
        action: 'user_invited',
        after_snapshot: {
          email: normalizedEmail,
          role,
          invited_at: new Date().toISOString(),
        },
        ip_address: req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip'),
        user_agent: req.headers.get('user-agent'),
      });

    if (auditError) {
      console.error('Error logging audit trail:');
    }

    // inviteUserByEmail already sends the real, token-bearing Auth invitation.
    // Do not send another email without an activation link.


    return new Response(
      JSON.stringify({ 
        success: true, 
        message: 'Invitation sent successfully',
        role_assigned: roleAssigned,
        user: { id: inviteData.user?.id, email: inviteData.user?.email }
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('invite-user: request failed');
    return requestFailure(error, corsHeaders);
  }
})
