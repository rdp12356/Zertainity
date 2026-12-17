import { readBoundedJsonObject, requestBodyFailure } from '../_shared/bounded-json.ts';
import { verifiedTokenHasAal2, mfaRequiredResponse } from '../_shared/verified-mfa.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'
import { corsHeadersFor } from '../_shared/cors.ts';
import { hashImpersonationToken } from '../_shared/impersonation-token.ts';


// ─── Rate Limiting ───────────────────────────────────────────────────────────
// Best-effort sliding window per client IP. Edge Function isolates are
// ephemeral, so this bounds per-isolate abuse; the one-time-token design
// below remains the real defense.
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const attempts = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  recent.push(now);
  attempts.set(key, recent);
  if (attempts.size > 10_000) {
    for (const [k, v] of attempts) {
      if (v.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) attempts.delete(k);
    }
  }
  return recent.length > RATE_LIMIT_MAX;
}

Deno.serve(async (req) => {
  const corsHeaders = { ...corsHeadersFor(req.headers.get("origin")), "Cache-Control": "no-store" };
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' } });

  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (isRateLimited(clientIp)) {
    return new Response(JSON.stringify({ error: 'Too many requests' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 429 });
  }

  try {
    const body = await readBoundedJsonObject(req, 4096);
    const { token } = body;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      return new Response(JSON.stringify({ error: 'token required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // A bearer token alone must never grant access to another user's profile.
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Authentication required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });
    }
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(authHeader.slice(7));
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid authentication token' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });
    }
    if (!verifiedTokenHasAal2(authHeader.slice(7), user.id)) return mfaRequiredResponse(corsHeaders);
    // Re-check live privileges. An admin whose access was revoked must not be
    // able to consume a still-unexpired impersonation token.
    const { data: adminRoles, error: adminRoleError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'owner'])
      .limit(1);
    if (adminRoleError || !adminRoles?.length) {
      return new Response(JSON.stringify({ error: 'Admin access required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 });
    }

    const tokenHash = await hashImpersonationToken(token);
    // Check authorization before the token is consumed, otherwise a failed caller
    // could invalidate a legitimate admin's one-time token.
    const { data: candidate } = await supabaseAdmin.from('impersonations')
      .select('admin_id').eq('token', tokenHash).eq('used', false)
      .gt('expires_at', new Date().toISOString()).maybeSingle();
    if (!candidate || candidate.admin_id !== user.id) {
      return new Response(JSON.stringify({ error: 'Token invalid or not authorized' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 });
    }

    // Atomic one-time consume: flip the row only if it is still unused AND
    // unexpired. Two concurrent requests can never both succeed, and the
    // single generic failure below avoids revealing which check failed.
    const { data: consumed, error: updErr } = await supabaseAdmin
      .from('impersonations')
      .update({ used: true })
      .eq('token', tokenHash)
      .eq('used', false)
      .eq('admin_id', user.id)
      .gt('expires_at', new Date().toISOString())
      .select('id, admin_id, target_user_id');

    if (updErr) {
      console.error('Consume impersonation error:', updErr);
      return new Response(JSON.stringify({ error: 'Failed to lookup token' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 });
    }

    const row = consumed?.[0];
    if (!row) return new Response(JSON.stringify({ error: 'Token invalid, already used, or expired' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });

    const { data: targetRoles, error: targetRoleError } = await supabaseAdmin.from('user_roles').select('role').eq('user_id',row.target_user_id);
    if (targetRoleError || targetRoles?.some(r=>r.role==='owner'||r.role==='admin') || row.target_user_id===user.id) return new Response(JSON.stringify({error:'Target not permitted'}),{status:403,headers:{...corsHeaders,'Content-Type':'application/json'}});

    // fetch user profile to return
    const { data: userProfile, error: profErr } = await supabaseAdmin
      .from('user_profiles')
      .select('id, display_name, avatar_url')
      .eq('id', row.target_user_id)
      .maybeSingle();

    if (profErr) console.error('Error fetching user profile:', profErr);

    // audit log insert
    try {
      const { error: auditError } = await supabaseAdmin.from('audit_log').insert({
        user_id: row.admin_id,
        action: 'impersonation_started',
        target_user_id: row.target_user_id,
        before_snapshot: null,
        after_snapshot: null,
        ip_address: req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || null
      });
      if (auditError) throw new Error('Audit write failed');
    } catch (e) {
      console.error('Failed to write audit log');
      return new Response(JSON.stringify({error:'Unable to complete audited request'}),{status:503,headers:{...corsHeaders,'Content-Type':'application/json'}});
    }

    return new Response(JSON.stringify({ target_user_id: row.target_user_id, profile: userProfile || null }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
  } catch (error) {
    const bodyFailure = requestBodyFailure(error, corsHeaders);
    if (bodyFailure) return bodyFailure;
    console.error('Unexpected error in consume-impersonation:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 });
  }
});
