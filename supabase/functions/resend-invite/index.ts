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
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Authorization required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user || !user.email_confirmed_at) {
      return new Response(JSON.stringify({ error: 'Invalid authentication token' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });
    }

    const { data: requestorRoles, error: roleCheckError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleCheckError || !requestorRoles || requestorRoles.length === 0) {
      return new Response(JSON.stringify({ error: 'Only admins and owners can resend invites' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 });
    }

    const actorSuspension = await supabaseAdmin.from('suspended_users').select('user_id').eq('user_id', user.id).maybeSingle();
    if (actorSuspension.error || actorSuspension.data) return new Response(JSON.stringify({ error: 'Access denied' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    const { email } = await readAdminJson<{ email?: string }>(req);
    if (typeof email !== 'string' || !email.trim()) {
      return new Response(JSON.stringify({ error: 'Email is required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return new Response(JSON.stringify({ error: 'Valid email required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    // Resend invite by calling Supabase admin invite endpoint
    const { data: inviteData, error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(normalizedEmail, { redirectTo: 'https://zertainity.in/auth' });

    if (inviteError) {
      console.error('Error resending invite:');
      return new Response(JSON.stringify({ error: 'Failed to resend invite' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 });
    }

    // Log audit
    try {
      await supabaseAdmin.from('audit_log').insert({
        user_id: user.id,
        target_user_id: inviteData.user?.id,
        action: 'invite_resent',
        after_snapshot: { email: normalizedEmail, resent_at: new Date().toISOString() },
        ip_address: req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip'),
        user_agent: req.headers.get('user-agent'),
      });
    } catch (e) {
      console.warn('Failed to write audit for resend:');
    }

    // Auth Admin has already sent the token-bearing invitation. Avoid duplicate mail.

    return new Response(JSON.stringify({ success: true, message: 'Invitation resent' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
  } catch (error) {
    console.error('resend-invite: request failed');
    return requestFailure(error, corsHeaders);
  }
});
