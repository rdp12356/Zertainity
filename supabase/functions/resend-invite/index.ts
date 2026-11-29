import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
      return new Response(JSON.stringify({ error: 'Only admins and owners can resend invites' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 403,
      });
    }

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'resend-invite', 10, 600);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    let body: { email?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON request body' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const normalizedEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
      return new Response(JSON.stringify({ error: 'Valid email is required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      });
    }

    const existing = await findExistingUserByEmail(supabaseAdmin, normalizedEmail);
    if (existing.error) {
      return new Response(JSON.stringify({ error: 'Failed to verify invitation status' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }
    if (!existing.user) {
      return new Response(JSON.stringify({ error: 'No pending invitation found for this email' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 404,
      });
    }
    if (existing.user.confirmed_at) {
      return new Response(JSON.stringify({ error: 'User has already confirmed their account' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 409,
      });
    }

    const { data: inviteData, error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(
      normalizedEmail,
      { redirectTo: 'https://www.zertainity.in/auth' }
    );

    if (inviteError) {
      console.error('Error resending invite:', inviteError.message);
      return new Response(JSON.stringify({ error: 'Failed to resend invite' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      });
    }

    const { data: targetRoles } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', existing.user.id);
    const assignedRole = targetRoles?.[0]?.role ?? 'user';

    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: user.id,
      target_user_id: inviteData.user?.id ?? existing.user.id,
      action: 'invite_resent',
      after_snapshot: { email: normalizedEmail, role: assignedRole, resent_at: new Date().toISOString() },
      ip_address: getTrustedClientIp(req),
      user_agent: req.headers.get('user-agent'),
    });
    if (auditErr) {
      console.warn('Failed to write audit for resend:', auditErr.message);
    }

    try {
      const notifResp = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/send-notification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': authHeader },
        body: JSON.stringify({
          to: normalizedEmail,
          subject: "Resent: You've been invited to Zertainity",
          type: 'invite',
          data: { role: assignedRole },
        }),
      });
      if (!notifResp.ok) {
        console.warn('Notification send failed for resend with status:', notifResp.status);
      }
    } catch (e) {
      console.warn('Notification send failed for resend:', e);
    }

    return new Response(JSON.stringify({ success: true, message: 'Invitation resent' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  } catch (error) {
    console.error('Unexpected error in resend-invite:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
});
