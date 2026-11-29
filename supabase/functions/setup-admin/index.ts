import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit, getTrustedClientIp } from '../_shared/rate-limit.ts';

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
    if (userError || !user || !user.email_confirmed_at) {
      return new Response(
        JSON.stringify({ error: 'Verified authentication token required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'setup-admin', 5, 600);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    const initialAdminEmail = Deno.env.get('INITIAL_ADMIN_EMAIL')?.trim().toLowerCase();
    const requestorEmail = user.email?.trim().toLowerCase();

    if (!initialAdminEmail) {
      return new Response(
        JSON.stringify({ error: 'Initial admin bootstrap is not configured' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (!requestorEmail || requestorEmail !== initialAdminEmail) {
      return new Response(
        JSON.stringify({ error: 'This account is not permitted to perform first admin setup' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const { data: existingAdmins, error: checkError } = await supabaseAdmin
      .from('user_roles')
      .select('id')
      .in('role', ['admin', 'owner'])
      .limit(1);

    if (checkError) {
      console.error('Error checking existing admins:', checkError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to check existing admins' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (existingAdmins && existingAdmins.length > 0) {
      return new Response(
        JSON.stringify({ error: 'An admin or owner user already exists. Setup is only allowed once.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 409 }
      );
    }

    const { error: insertError } = await supabaseAdmin
      .from('user_roles')
      .insert({ user_id: user.id, role: 'admin' });

    if (insertError) {
      console.error('Error creating first admin:', insertError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to create admin user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: user.id,
      target_user_id: user.id,
      action: 'initial_admin_setup',
      after_snapshot: { role: 'admin' },
      ip_address: getTrustedClientIp(req),
      user_agent: req.headers.get('user-agent'),
    });
    if (auditErr) {
      console.error('Error logging initial admin setup:', auditErr.message);
    }

    return new Response(
      JSON.stringify({ success: true, message: 'First admin user created successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in setup-admin:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
