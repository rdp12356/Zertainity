import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.75.1';
import { Resend } from 'https://esm.sh/resend@4.0.0';
import { corsHeadersFor } from '../_shared/cors.ts';
import { buildSelfDeletionEmail } from '../_shared/email-templates.ts';
import { checkRateLimit } from '../_shared/rate-limit.ts';

const REAUTH_WINDOW_SECS = 5 * 60; // Require interactive auth within last 5 minutes

interface JwtClaims {
  iat?: number;
  amr?: Array<{ method?: string; timestamp?: number }>;
}

/**
 * Decodes claims from an ALREADY-verified Supabase JWT (`auth.getUser(token)`
 * succeeded). Never call this before signature/revocation verification.
 */
function decodeVerifiedJwtClaims(token: string): JwtClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = new TextDecoder().decode(
      Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
    );
    return JSON.parse(json) as JwtClaims;
  } catch {
    return null;
  }
}

/**
 * Returns the Unix timestamp (seconds) of the caller's most recent interactive
 * authentication (password sign-in, OAuth flow, or OTP verification).
 * Prefers `amr[].timestamp` (which passive refresh_token renewals do not bump),
 * falling back to `user.last_sign_in_at`.
 */
function getInteractiveAuthTimestampSecs(
  token: string,
  lastSignInAt?: string | null
): number | null {
  const claims = decodeVerifiedJwtClaims(token);
  const amrTimestamps = Array.isArray(claims?.amr)
    ? claims.amr
        .map((entry) => (typeof entry?.timestamp === 'number' ? entry.timestamp : 0))
        .filter((ts) => ts > 0)
    : [];

  if (amrTimestamps.length > 0) {
    return Math.max(...amrTimestamps);
  }

  if (lastSignInAt) {
    const parsedMs = Date.parse(lastSignInAt);
    if (!Number.isNaN(parsedMs)) {
      return Math.floor(parsedMs / 1000);
    }
  }

  return null;
}

/**
 * Produces a non-linkable audit reference for the deletion record.
 * Uses server-keyed HMAC-SHA256 if AUDIT_HASH_SECRET is configured, otherwise
 * generates a one-way random tombstone UUID (never unsalted SHA-256(user.id),
 * which would remain correlatable against historical UUID backups).
 */
async function computeAuditReference(userId: string): Promise<string> {
  const hmacSecret = Deno.env.get('AUDIT_HASH_SECRET')?.trim();
  if (hmacSecret) {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(hmacSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(userId));
    const hex = Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `hmac:${hex}`;
  }
  return `anon:${crypto.randomUUID()}`;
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
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    // Distributed rate limit (fail-closed): 5 deletion attempts per 10 minutes per user
    const rl = await checkRateLimit(supabaseAdmin, user.id, 'delete-own-account', 5, 600);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({ error: rl.error ?? 'Too many requests. Please try again later.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: rl.statusCode }
      );
    }

    // Server-side interactive authentication freshness check (prevents stale/stolen JWT deletion)
    const nowSecs = Math.floor(Date.now() / 1000);
    const authTs = getInteractiveAuthTimestampSecs(token, user.last_sign_in_at);
    if (!authTs || nowSecs - authTs > REAUTH_WINDOW_SECS || authTs > nowSecs + 60) {
      return new Response(
        JSON.stringify({
          error: 'Recent authentication is required before deleting your account. Please re-authenticate and try again.',
          code: 'REAUTH_REQUIRED',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    let body: { confirmText?: unknown; confirmationNonce?: unknown } = {};
    try {
      body = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON body' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    if (body.confirmText !== 'DELETE') {
      return new Response(
        JSON.stringify({ error: 'Explicit confirmation ("DELETE") is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Require single-use confirmation nonce (>= 6 chars) to prevent concurrent replay
    const nonce = typeof body.confirmationNonce === 'string' ? body.confirmationNonce.trim().slice(0, 128) : '';
    if (nonce.length < 6) {
      return new Response(
        JSON.stringify({ error: 'Valid confirmationNonce is required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }
    const nonceGuard = await checkRateLimit(
      supabaseAdmin,
      `${user.id}:${nonce}`,
      'delete-own-account',
      1,
      600
    );
    if (!nonceGuard.allowed) {
      return new Response(
        JSON.stringify({ error: 'Confirmation request already processed or rate-limited.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: nonceGuard.statusCode }
      );
    }

    // Protect platform owner accounts from accidental self-deletion (fail closed on DB error)
    const { data: ownerRoles, error: ownerRoleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .eq('role', 'owner');

    if (ownerRoleError) {
      console.error('Owner role check failed during delete-own-account:', ownerRoleError.message);
      return new Response(
        JSON.stringify({ error: 'Failed to verify account ownership status' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (ownerRoles && ownerRoles.length > 0) {
      return new Response(
        JSON.stringify({ error: 'Owner accounts cannot be self-deleted. Transfer ownership first.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    const userEmail = user.email;
    const deletionRef = await computeAuditReference(user.id);

    // Capture IDs for SET NULL tables BEFORE deleting auth.users, because
    // ON DELETE SET NULL would otherwise null out user_id and orphan them.
    const [
      { data: sharedRows, error: sharedFetchErr },
      { data: analysisRows, error: analysisFetchErr },
    ] = await Promise.all([
      supabaseAdmin.from('shared_results').select('id').eq('user_id', user.id),
      supabaseAdmin.from('analysis_results').select('id').eq('user_id', user.id),
    ]);
    if (sharedFetchErr || analysisFetchErr) {
      console.error('Failed to enumerate user records before deletion:', {
        sharedFetchErr,
        analysisFetchErr,
      });
      return new Response(
        JSON.stringify({ error: 'Failed to prepare account deletion. Please try again.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }
    const sharedIds = (sharedRows ?? []).map((r: { id: string }) => r.id);
    const analysisIds = (analysisRows ?? []).map((r: { id: string }) => r.id);

    // Invalidate ALL unused impersonation tokens targeting or issued by this user
    // BEFORE deleting auth.users (fail closed so stale tokens never survive deletion)
    const [{ error: targetImpErr }, { error: adminImpErr }] = await Promise.all([
      supabaseAdmin
        .from('impersonations')
        .update({ used: true })
        .eq('target_user_id', user.id)
        .eq('used', false),
      supabaseAdmin
        .from('impersonations')
        .update({ used: true })
        .eq('admin_id', user.id)
        .eq('used', false),
    ]);
    if (targetImpErr || adminImpErr) {
      console.error('Failed to invalidate impersonation tokens:', {
        targetImpErr,
        adminImpErr,
      });
      return new Response(
        JSON.stringify({ error: 'Failed to prepare account deletion. Please try again.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // 1. Delete the Supabase Auth user FIRST so an active login can never remain
    //    if a secondary table cleanup fails. Foreign keys with ON DELETE CASCADE
    //    (user_profiles, user_roles, user_saved_careers, suspended_users, career_history)
    //    cascade automatically.
    const { error: deleteAuthErr } = await supabaseAdmin.auth.admin.deleteUser(user.id);
    if (deleteAuthErr) {
      console.error('Failed to delete auth user:', deleteAuthErr);
      return new Response(
        JSON.stringify({ error: 'Failed to delete account' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // 2. Clean up captured SET NULL records (shared_results, analysis_results),
    //    orphaned PII logs (`user_activity_log`), and defense-in-depth CASCADE tables
    const cleanupErrors: string[] = [];
    for (let i = 0; i < sharedIds.length; i += 100) {
      const chunk = sharedIds.slice(i, i + 100);
      const { error } = await supabaseAdmin.from('shared_results').delete().in('id', chunk);
      if (error) cleanupErrors.push('shared_results');
    }
    for (let i = 0; i < analysisIds.length; i += 100) {
      const chunk = analysisIds.slice(i, i + 100);
      const { error } = await supabaseAdmin.from('analysis_results').delete().in('id', chunk);
      if (error) cleanupErrors.push('analysis_results');
    }
    for (const table of ['career_history', 'user_saved_careers', 'user_activity_log', 'user_roles', 'user_profiles']) {
      const col = table === 'user_profiles' ? 'id' : 'user_id';
      const { error } = await supabaseAdmin.from(table).delete().eq(col, user.id);
      if (error) cleanupErrors.push(table);
    }
    if (cleanupErrors.length > 0) {
      console.error('Partial secondary cleanup failure after auth deletion:', cleanupErrors);
      return new Response(
        JSON.stringify({ error: 'Account deleted, but secondary data cleanup did not complete cleanly.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    // 3. Minimized non-linkable audit trail (no raw user_id, email, IP, or unsalted hash)
    const { error: auditErr } = await supabaseAdmin.from('audit_log').insert({
      user_id: null,
      target_user_id: null,
      action: 'account_self_deleted',
      before_snapshot: null,
      after_snapshot: {
        deletion_ref: deletionRef,
        deleted_at: new Date().toISOString(),
      },
      ip_address: null,
    });
    if (auditErr) {
      console.warn('Audit log insert warning:', auditErr.message);
    }

    // 4. Best-effort confirmation email via Resend (never fails the deletion)
    const resendKey = Deno.env.get('RESEND_API_KEY');
    if (resendKey && userEmail) {
      try {
        const resend = new Resend(resendKey);
        const { error: emailErr } = await resend.emails.send({
          from: 'Zertainity <noreply@zertainity.in>',
          to: [userEmail],
          subject: 'Your Zertainity account has been deleted',
          html: buildSelfDeletionEmail(),
        });
        if (emailErr) {
          console.warn('Deletion confirmation email warning:', emailErr.message ?? 'provider error');
        }
      } catch (emailErr) {
        console.warn('Deletion confirmation email failed:', emailErr);
      }
    }

    return new Response(
      JSON.stringify({ success: true, message: 'Account permanently deleted' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (err) {
    console.error('Unexpected error in delete-own-account:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
});
