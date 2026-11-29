import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

async function listAllAuthUsers(supabaseAdmin: any) {
  const allUsers: any[] = [];
  let page = 1;
  const perPage = 1000;
  while (true) {
    const res = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (res.error) return { error: res.error, users: [] as any[] };
    const batch = res.data?.users ?? [];
    allUsers.push(...batch);
    if (batch.length < perPage) return { error: null, users: allUsers };
    page += 1;
  }
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get('origin'));
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 405,
    });
  }

  try {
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

    const token = authHeader.replace('Bearer ', '').trim();
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user || !user.email_confirmed_at) {
      return new Response(JSON.stringify({ error: 'Invalid authentication token' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      });
    }

    const { data: suspendedActor, error: suspErr } = await supabaseAdmin
      .from('suspended_users')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (suspErr || suspendedActor) {
      return new Response(JSON.stringify({ error: 'Account is not active' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleCheckError || !requestorRoles || requestorRoles.length === 0) {
      return new Response(JSON.stringify({ error: 'Only admins and owners can view users' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'list-users', 30, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    const [usersResult, profilesResult, suspendedResult, rolesResult] = await Promise.all([
      listAllAuthUsers(supabaseAdmin),
      supabaseAdmin.from('user_profiles').select('id, display_name, avatar_url, phone_number, date_of_birth, location, bio'),
      supabaseAdmin.from('suspended_users').select('user_id'),
      supabaseAdmin.from('user_roles').select('user_id, role'),
    ]);

    if (usersResult.error || profilesResult.error || suspendedResult.error || rolesResult.error) {
      console.error('list-users query failed');
      return new Response(JSON.stringify({ error: 'Failed to fetch user directory' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }

    const profilesMap = new Map((profilesResult.data || []).map((profile: any) => [profile.id, profile]));
    const suspendedSet = new Set((suspendedResult.data || []).map((row: any) => row.user_id));
    const rolesMap = new Map<string, string[]>();

    (rolesResult.data || []).forEach((row: any) => {
      const currentRoles = rolesMap.get(row.user_id) || [];
      currentRoles.push(row.role);
      rolesMap.set(row.user_id, currentRoles);
    });

    const users = usersResult.users.map((authUser: any) => ({
      id: authUser.id,
      email: authUser.email || '',
      created_at: authUser.created_at,
      last_sign_in_at: authUser.last_sign_in_at || null,
      invited_at: authUser.invited_at || authUser.created_at || null,
      is_pending_invite: !authUser.confirmed_at,
      roles: rolesMap.get(authUser.id) || [],
      profile: profilesMap.get(authUser.id) || null,
      is_suspended: suspendedSet.has(authUser.id),
    }));

    return new Response(JSON.stringify({ users }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  } catch (error) {
    console.error('Unexpected error in list-users:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
});
