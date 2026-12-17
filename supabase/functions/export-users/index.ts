import { verifiedTokenHasAal2, mfaRequiredResponse } from '../_shared/verified-mfa.ts';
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
    
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }
    if (!verifiedTokenHasAal2(token, user.id)) return mfaRequiredResponse(corsHeaders);

    // Check if the requesting user is an admin or owner
    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleCheckError || !requestorRoles || requestorRoles.length === 0) {
      console.error('Permission denied: User is not an admin or owner');
      return new Response(
        JSON.stringify({ error: 'Only admins and owners can export users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    console.log('Exporting users...');

    // Get all users with their data
    const { data: usersData, error: usersError } = await supabaseAdmin.rpc('get_all_users_with_roles');

    if (usersError) {
      console.error('Error fetching users:', usersError);
      return new Response(
        JSON.stringify({ error: 'Failed to fetch users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // Get profiles
    const { data: profiles } = await supabaseAdmin
      .from('user_profiles')
      .select('*');

    // Get suspended users
    const { data: suspendedUsers } = await supabaseAdmin
      .from('suspended_users')
      .select('user_id');

    const suspendedUserIds = new Set(suspendedUsers?.map(s => s.user_id) || []);
    const profilesMap = new Map(profiles?.map(p => [p.id, p]) || []);

    // Escape CSV values and neutralize spreadsheet formula injection from user-controlled fields.
    const csvCell = (value: unknown): string => {
      const raw = String(value ?? '');
      const safe = /^[\s\uFEFF\u200B]*[=+@-]/u.test(raw) ? `'${raw}` : raw;
      return '"' + safe.replaceAll('"', '""') + '"';
    };

    // Create CSV content
    const csvRows = [
      ['Email', 'User ID', 'Roles', 'Status', 'Created At', 'Last Sign In', 'Phone', 'Date of Birth', 'Location'].join(',')
    ];

    usersData.forEach((user: any) => {
      const profile = profilesMap.get(user.id);
      const status = suspendedUserIds.has(user.id) ? 'Suspended' : 'Active';
      const roles = Array.isArray(user.roles) ? user.roles.join(';') : '';
      
      csvRows.push([
        user.email || '',
        user.id || '',
        roles,
        status,
        user.created_at || '',
        user.last_sign_in_at || '',
        profile?.phone_number || '',
        profile?.date_of_birth || '',
        profile?.location || ''
      ].map(csvCell).join(','));
    });

    const csvContent = csvRows.join('\n');

    return new Response(
      csvContent,
      { 
        headers: { 
          ...corsHeaders, 
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="users-export-${new Date().toISOString()}.csv"`
        }, 
        status: 200 
      }
    );
  } catch (error) {
    console.error('Unexpected error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
})
