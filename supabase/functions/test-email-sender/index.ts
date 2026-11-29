import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { Resend } from 'https://esm.sh/resend@4.0.0';
import { corsHeadersFor } from '../_shared/cors.ts';
import {
  buildInviteEmail,
  buildRoleChangeEmail,
  buildDeletionEmail,
  buildSuspensionEmail,
  buildWelcomeEmail,
  buildGenericEmail,
  getVerificationTemplate,
  getPasswordResetTemplate,
  getMagicLinkTemplate,
} from '../_shared/email-templates.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

const TEMPLATES: Record<string, () => { subject: string; html: string }> = {
  invite: () => ({
    subject: "Test [Invite]: You've been invited to join Zertainity",
    html: buildInviteEmail('editor'),
  }),
  role_change: () => ({
    subject: 'Test [Role Update]: Your role has been updated',
    html: buildRoleChangeEmail('admin', 'system test runner'),
  }),
  deletion: () => ({
    subject: 'Test [Account Deletion]: Your account has been removed',
    html: buildDeletionEmail(),
  }),
  suspension: () => ({
    subject: 'Test [Suspension]: Your account has been suspended',
    html: buildSuspensionEmail('Violating community guidelines (Demo Test)'),
  }),
  welcome: () => ({
    subject: 'Test [Welcome]: Welcome to Zertainity!',
    html: buildWelcomeEmail(),
  }),
  generic: () => ({
    subject: 'Test [Generic]: System Status Update',
    html: buildGenericEmail(
      'System Status Update',
      'This is a generic system notification to verify the typography and button pill style of standard emails.',
      'Open Dashboard',
      'https://zertainity.in'
    ),
  }),
  verify: () => ({
    subject: 'Test [Auth - Confirm Signup]: Verify your email — Zertainity',
    html: getVerificationTemplate().replace('{{ .ConfirmationURL }}', 'https://zertainity.in/verify?token=test'),
  }),
  reset: () => ({
    subject: 'Test [Auth - Reset Password]: Reset your password — Zertainity',
    html: getPasswordResetTemplate().replace('{{ .ConfirmationURL }}', 'https://zertainity.in/reset?token=test'),
  }),
  magic_link: () => ({
    subject: 'Test [Auth - Magic Link]: Your login link — Zertainity',
    html: getMagicLinkTemplate().replace('{{ .ConfirmationURL }}', 'https://zertainity.in/login?token=test'),
  }),
};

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

    // Enforce admin/owner role server-side
    const { data: roles, error: roleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner']);

    if (roleError || !roles || roles.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: admin or owner access required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    // Distributed rate limit (fail-closed): 3 requests per 10 minutes per admin
    const rl = await checkRateLimit(supabaseAdmin, user.id, 'test-email-sender', 3, 600);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded. Try again later.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    let body: { template?: unknown } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    // Restrict to a single template per invocation (default: 'generic')
    const templateKey = typeof body.template === 'string' && body.template in TEMPLATES
      ? body.template
      : 'generic';

    // Restrict recipient strictly to the authenticated admin's own @zertainity.in email
    const recipient = user.email?.trim().toLowerCase() ?? '';
    if (!recipient || !recipient.endsWith('@zertainity.in')) {
      return new Response(
        JSON.stringify({ error: 'Recipient restricted to verified @zertainity.in admin accounts' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    if (!resendApiKey) {
      return new Response(
        JSON.stringify({ error: 'Email service is not configured' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 }
      );
    }

    const resend = new Resend(resendApiKey);
    const { subject, html } = TEMPLATES[templateKey]();

    const { error: sendError } = await resend.emails.send({
      from: 'Zertainity <noreply@zertainity.in>',
      to: [recipient],
      subject,
      html,
    });

    if (sendError) {
      console.error('Resend send error:', sendError);
      return new Response(
        JSON.stringify({ error: 'Failed to send test email' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 502 }
      );
    }

    return new Response(
      JSON.stringify({ success: true, template: templateKey, recipient }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (err) {
    console.error('Unexpected error in test-email-sender:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
