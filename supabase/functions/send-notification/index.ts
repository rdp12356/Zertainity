import { Resend } from 'https://esm.sh/resend@4.0.0';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeadersFor } from '../_shared/cors.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';
import {
  buildInviteEmail,
  buildRoleChangeEmail,
  buildDeletionEmail,
  buildSuspensionEmail,
  buildWelcomeEmail,
  buildGenericEmail,
} from '../_shared/email-templates.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_TYPES = ['invite', 'role_change', 'deletion', 'suspension', 'welcome', 'generic'] as const;

interface NotificationRequest {
  to?: unknown;
  subject?: unknown;
  type?: unknown;
  data?: {
    role?: string;
    newRole?: string;
    reason?: string;
    changedBy?: string;
    title?: string;
    message?: string;
    ctaText?: string;
    ctaUrl?: string;
  };
}

function buildHtmlFromType(type: string, data: NotificationRequest['data']): string {
  switch (type) {
    case 'invite':
      return buildInviteEmail(data?.role ?? 'user');
    case 'role_change':
      return buildRoleChangeEmail(data?.newRole ?? 'user', data?.changedBy);
    case 'deletion':
      return buildDeletionEmail();
    case 'suspension':
      return buildSuspensionEmail(data?.reason);
    case 'welcome':
      return buildWelcomeEmail();
    case 'generic':
      return buildGenericEmail(
        data?.title ?? 'Notification',
        data?.message ?? '',
        data?.ctaText,
        data?.ctaUrl,
      );
    default:
      return buildGenericEmail('Notification', 'You have a new notification from Zertainity.');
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

    const rl = await checkRateLimit(supabaseAdmin, user.id, 'send-notification', 30, 300);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Rate limit exceeded' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    const resendApiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
    if (!resendApiKey) {
      console.error('RESEND_API_KEY is not configured');
      return new Response(
        JSON.stringify({ error: 'Email service is not configured' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 }
      );
    }

    let body: NotificationRequest;
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON request body' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const to = typeof body?.to === 'string' ? body.to.trim().toLowerCase() : '';
    const subjectRaw = typeof body?.subject === 'string' ? body.subject.trim() : '';
    const subject = subjectRaw.replace(/[\r\n]+/g, ' ').slice(0, 200);
    const notifType = typeof body?.type === 'string' ? body.type.trim() : 'generic';

    if (!to || to.length > 254 || !EMAIL_REGEX.test(to) || !subject) {
      return new Response(
        JSON.stringify({ error: 'Valid recipient email and subject are required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    if (!ALLOWED_TYPES.includes(notifType as (typeof ALLOWED_TYPES)[number])) {
      return new Response(
        JSON.stringify({ error: 'Unsupported notification template type' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Never allow arbitrary untrusted raw HTML relay; always render escaped templates
    const emailHtml = buildHtmlFromType(notifType, body?.data);

    const resend = new Resend(resendApiKey);
    const { data: emailData, error: sendError } = await resend.emails.send({
      from: 'Zertainity <noreply@zertainity.in>',
      to: [to],
      subject,
      html: emailHtml,
    });

    if (sendError) {
      console.error('Resend API rejected notification:', sendError.message ?? 'unknown provider error');
      return new Response(
        JSON.stringify({ error: 'Failed to send notification email' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 502 }
      );
    }

    console.log(`Notification sent (${notifType}) by actor ${user.id}, id=${emailData?.id ?? 'unknown'}`);

    return new Response(
      JSON.stringify({ success: true, id: emailData?.id ?? null }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    console.error('Error sending notification:', error instanceof Error ? error.message : 'unknown error');
    return new Response(
      JSON.stringify({ error: 'Failed to send notification' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
