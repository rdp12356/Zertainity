import { readBoundedJsonObject, requestBodyFailure } from '../_shared/bounded-json.ts';
import { verifiedTokenHasAal2, mfaRequiredResponse } from '../_shared/verified-mfa.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'
import { corsHeadersFor } from '../_shared/cors.ts';
import { newImpersonationToken, hashImpersonationToken } from '../_shared/impersonation-token.ts';


Deno.serve(async (req) => {
  const corsHeaders = { ...corsHeadersFor(req.headers.get("origin")), "Cache-Control": "no-store" };
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' } });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return new Response(JSON.stringify({ error: 'Authorization required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !user) return new Response(JSON.stringify({ error: 'Invalid auth token' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });
    if (!verifiedTokenHasAal2(token, user.id)) return mfaRequiredResponse(corsHeaders);

    const body = await readBoundedJsonObject(req, 4096);
    const { targetUserId } = body;
    if (typeof targetUserId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId) || targetUserId === user.id) return new Response(JSON.stringify({ error: 'targetUserId required' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 });

    // Verify caller is admin
    const { data: roles, error: rolesError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin','owner']);

    if (rolesError) return new Response(JSON.stringify({ error: 'Failed to verify roles' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 });
    if (!roles || roles.length === 0) return new Response(JSON.stringify({ error: 'Not authorized' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 });

    const { data: targetRoles, error: targetRoleError } = await supabaseAdmin.from('user_roles').select('role').eq('user_id',targetUserId);
    if (targetRoleError || targetRoles?.some(r=>r.role==='owner'||r.role==='admin')) return new Response(JSON.stringify({error:'Target not permitted'}),{status:403,headers:{...corsHeaders,'Content-Type':'application/json'}});
    const tokenValue = newImpersonationToken();
    const tokenHash = await hashImpersonationToken(tokenValue);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 minutes

    const { error: insertErr } = await supabaseAdmin
      .from('impersonations')
      .insert({ token: tokenHash, admin_id: user.id, target_user_id: targetUserId, expires_at: expiresAt });

    if (insertErr) {
      console.error('Insert impersonation error:', insertErr);
      return new Response(JSON.stringify({ error: 'Failed to create impersonation token' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 });
    }

    return new Response(JSON.stringify({ token: tokenValue, expires_at: expiresAt }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
  } catch (error) {
    const bodyFailure = requestBodyFailure(error, corsHeaders);
    if (bodyFailure) return bodyFailure;
    console.error('Unexpected error in create-impersonation:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 });
  }
});
