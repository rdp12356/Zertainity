import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'
import { corsHeadersFor } from '../_shared/cors.ts';


Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req.headers.get("origin"));
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') return new Response(JSON.stringify({error:'Method not allowed'}), {status:405,headers:{...corsHeaders,'Content-Type':'application/json'}});
  if (Deno.env.get('ENABLE_ADMIN_BOOTSTRAP') !== 'true') return new Response(JSON.stringify({error:'Admin bootstrap disabled'}), {status:403,headers:{...corsHeaders,'Content-Type':'application/json'}});
  try {
    // Get the authorization header
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Authorization required' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    // Use service role client to verify the JWT and get user info
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    // Verify the JWT token by getting user info
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(token);
    
    if (userError || !user) {
      console.error('Authentication failed:', userError);
      return new Response(
        JSON.stringify({ error: 'Invalid authentication token' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      );
    }

    const userId = user.id;
    console.log('Authenticated user attempting setup:', userId);

    const initialAdminEmail = Deno.env.get('INITIAL_ADMIN_EMAIL')?.trim().toLowerCase();
    const requestorEmail = user.email?.trim().toLowerCase();

    if (!initialAdminEmail) {
      return new Response(
        JSON.stringify({ error: 'Initial admin bootstrap is not configured' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    if (!user.email_confirmed_at || !requestorEmail || requestorEmail !== initialAdminEmail) {
      return new Response(
        JSON.stringify({ error: 'This account is not permitted to perform first admin setup' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      );
    }

    console.log('Checking if any admin exists...')
    
    // Check if any admin already exists
    const { data: existingAdmins, error: checkError } = await supabaseAdmin
      .from('user_roles')
      .select('id')
      .in('role', ['admin', 'owner'])
      .limit(1)

    if (checkError) {
      console.error('Error checking for existing admins:', checkError)
      return new Response(
        JSON.stringify({ error: 'Failed to check existing admins' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      )
    }

    if (existingAdmins && existingAdmins.length > 0) {
      console.log('Admin already exists, setup not allowed')
      return new Response(
        // NOTE: Return 200 with an error payload instead of 403.
        // Some frontends treat non-2xx edge function responses as hard runtime errors.
        JSON.stringify({ error: 'An admin user already exists. Setup is only allowed once.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    console.log('No admin exists, creating first admin for user:', userId)

    // Create the first admin
    const { error: insertError } = await supabaseAdmin
      .from('user_roles')
      .insert({ user_id: userId, role: 'admin' })

    if (insertError) {
      console.error('Error creating admin:', insertError)
      return new Response(
        JSON.stringify({ error: 'Failed to create admin user' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      )
    }

    console.log('First admin created successfully')

    return new Response(
      JSON.stringify({ success: true, message: 'First admin user created successfully' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (error) {
    console.error('Unexpected error:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
