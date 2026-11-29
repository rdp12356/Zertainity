import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

function formatCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get('origin'));
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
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

    if (userError || !user) {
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

    const { data: suspendedRow, error: suspCheckError } = await supabaseAdmin
      .from('suspended_users')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (suspCheckError || suspendedRow) {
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
        JSON.stringify({ error: 'Only admins and owners can export users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'export-users', 5, 600);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    const { data: usersData, error: usersError } = await supabaseAdmin.rpc('get_all_users_with_roles');
    if (usersError) {
      console.error('Error fetching users:', usersError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to fetch users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const { data: profiles, error: profilesError } = await supabaseAdmin
      .from('user_profiles')
      .select('id, phone_number, date_of_birth, location');

    if (profilesError) {
      console.error('Error fetching profiles:', profilesError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to export user profiles' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const { data: suspendedUsers, error: suspendedError } = await supabaseAdmin
      .from('suspended_users')
      .select('user_id');

    if (suspendedError) {
      console.error('Error fetching suspended users:', suspendedError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to export suspension status' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const suspendedUserIds = new Set(suspendedUsers?.map((s) => s.user_id) || []);
    const profilesMap = new Map(profiles?.map((p) => [p.id, p]) || []);

    const csvRows = [
      ['Email', 'User ID', 'Roles', 'Status', 'Created At', 'Last Sign In', 'Phone', 'Date of Birth', 'Location'].join(','),
    ];

    (usersData || []).forEach((u: any) => {
      const profile = profilesMap.get(u.id);
      const status = suspendedUserIds.has(u.id) ? 'Suspended' : 'Active';
      const roles = Array.isArray(u.roles) ? u.roles.join(';') : '';

      csvRows.push([
        u.email || '',
        u.id || '',
        roles,
        status,
        u.created_at || '',
        u.last_sign_in_at || '',
        profile?.phone_number || '',
        profile?.date_of_birth || '',
        profile?.location || '',
      ].map(formatCsvCell).join(','));
    });

    const csvContent = csvRows.join('\n');
    const safeDate = new Date().toISOString().replace(/[:.]/g, '-');

    return new Response(csvContent, {
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="users-export-${safeDate}.csv"`,
      },
      status: 200,
    });
  } catch (error) {
    console.error('Unexpected error in export-users:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
