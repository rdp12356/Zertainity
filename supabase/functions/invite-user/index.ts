import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ROLES = ['user', 'editor', 'manager', 'admin', 'owner'] as const;

async function findExistingUserByEmail(supabaseAdmin: any, targetEmail: string) {
  let page = 1;
  const perPage = 1000;
  while (true) {
    const res = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (res.error) return { error: res.error, user: null };
    const users = res.data?.users ?? [];
    const match = users.find((u: any) => String(u.email || '').trim().toLowerCase() === targetEmail);
    if (match) return { error: null, user: match };
    if (users.length < perPage) return { error: null, user: null };
    page += 1;
  }
}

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

    const { data: userRoles, error: roleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleError || !userRoles || userRoles.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Admin or Owner access required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const isOwner = userRoles.some((r: { role: string }) => r.role === 'owner');

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'invite-user', 20, 600);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    let body: { email?: unknown; role?: unknown; profileData?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON request body' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const normalizedEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = typeof body?.role === 'string' ? body.role.trim() : 'user';

    if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
      return new Response(
        JSON.stringify({ error: 'Valid email is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    if (!VALID_ROLES.includes(role as (typeof VALID_ROLES)[number])) {
      return new Response(
        JSON.stringify({ error: 'Invalid role' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Prevent horizontal-to-vertical privilege escalation: only owner may invite admin/owner
    if ((role === 'admin' || role === 'owner') && !isOwner) {
      return new Response(
        JSON.stringify({ error: 'Only owners can invite admin or owner accounts' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const existingCheck = await findExistingUserByEmail(supabaseAdmin, normalizedEmail);
    if (existingCheck.error) {
      console.error('Error checking existing users:', existingCheck.error.message);
      return new Response(
        JSON.stringify({ error: 'Failed to verify existing users' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (existingCheck.user) {
      const isPendingInvite = !existingCheck.user.confirmed_at;
      return new Response(
        JSON.stringify({
          success: false,
          error: isPendingInvite
            ? 'An invitation is already pending for this email'
            : 'A user with this email already exists',
          code: isPendingInvite ? 'PENDING_INVITE_EXISTS' : 'USER_EXISTS',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 409 }
      );
    }

    const { data: inviteData, error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(
      normalizedEmail,
      { redirectTo: 'https://www.zertainity.in/auth' }
    );

    if (inviteError || !inviteData?.user) {
      console.error('Error inviting user:', inviteError?.message);
      return new Response(
        JSON.stringify({ error: 'Failed to invite user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (role !== 'user') {
      const { error: roleInsertError } = await supabaseAdmin
        .from('user_roles')
        .insert({ user_id: inviteData.user.id, role });

      if (roleInsertError) {
        console.error('Error assigning invited user role; rolling back invite:', roleInsertError.message);
        await supabaseAdmin.auth.admin.deleteUser(inviteData.user.id);
        return new Response(
          JSON.stringify({ error: 'Failed to assign role to invited user' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
        );
      }
    }

    if (body?.profileData && typeof body.profileData === 'object' && !Array.isArray(body.profileData)) {
      const p = body.profileData as Record<string, unknown>;
      const profileUpsert: Record<string, string> = { id: inviteData.user.id };
      if (typeof p.avatar_url === 'string' && /^https?:\/\//i.test(p.avatar_url.trim()) && p.avatar_url.trim().length <= 500) {
        profileUpsert.avatar_url = p.avatar_url.trim();
      }
      if (typeof p.date_of_birth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date_of_birth.trim())) {
        profileUpsert.date_of_birth = p.date_of_birth.trim();
      }
      if (typeof p.phone_number === 'string' && p.phone_number.trim().length <= 30) {
        profileUpsert.phone_number = p.phone_number.trim();
      }
      if (typeof p.location === 'string' && p.location.trim().length <= 200) {
        profileUpsert.location = p.location.trim();
      }
      if (Object.keys(profileUpsert).length > 1) {
        const { error: profileError } = await supabaseAdmin
          .from('user_profiles')
          .upsert(profileUpsert, { onConflict: 'id' });
        if (profileError) {
          console.error('Error saving invited user profile:', profileError.message);
        }
      }
    }

    const { error: auditError } = await supabaseAdmin
      .from('audit_log')
      .insert({
        user_id: user.id,
        target_user_id: inviteData.user.id,
        action: 'user_invited',
        after_snapshot: {
          email: normalizedEmail,
          role,
          invited_at: new Date().toISOString(),
        },
        ip_address: getTrustedClientIp(req),
        user_agent: req.headers.get('user-agent'),
      });

    if (auditError) {
      console.error('Error logging invite audit trail:', auditError.message);
    }

    try {
      const notificationResponse = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-notification`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': authHeader,
        },
        body: JSON.stringify({
          to: normalizedEmail,
          subject: "You've been invited to Zertainity",
          type: 'invite',
          data: { role },
        }),
      });
      if (!notificationResponse.ok) {
        console.warn('Notification send failed with status:', notificationResponse.status);
      }
    } catch (notifError) {
      console.error('Error sending invitation notification:', notifError);
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Invitation sent successfully',
        user: {
          id: inviteData.user.id,
          email: inviteData.user.email,
        },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in invite-user:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
