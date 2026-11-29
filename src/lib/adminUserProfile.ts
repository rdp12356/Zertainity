const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ToastFn {
  (opts: { title: string; description?: string; variant?: "default" | "destructive" }): unknown;
}

export interface AdminProfileSupabaseLike {
  auth: {
    getSession: () => Promise<{
      data: { session: { access_token?: string } | null };
      error: { message?: string } | null;
    }>;
  };
  functions: {
    invoke: (
      fnName: string,
      opts: {
        headers: Record<string, string>;
        body: {
          targetUserId: string;
          display_name: string | null;
          phone_number: string | null;
          location: string | null;
          bio: string | null;
        };
      }
    ) => Promise<{ data: { success?: boolean; updated?: number; error?: string } | null; error: unknown }>;
  };
}

export interface SaveAdminUserProfileParams {
  targetUserId: string;
  display_name: string;
  phone_number: string;
  location: string;
  bio: string;
  supabaseClient: AdminProfileSupabaseLike;
  onSaved: () => void;
  refreshUsers: () => Promise<void>;
  toast: ToastFn;
}

function normalizeOptionalField(val: string): string | null {
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Updates a user's profile via the audited `update-user-profile` Edge Function
 * (`admin_update_profile_audited` RPC) and only refreshes/closes on confirmed success.
 */
export async function saveAdminUserProfile({
  targetUserId,
  display_name,
  phone_number,
  location,
  bio,
  supabaseClient,
  onSaved,
  refreshUsers,
  toast,
}: SaveAdminUserProfileParams): Promise<boolean> {
  if (!UUID_PATTERN.test(targetUserId)) {
    toast({
      title: "Update Failed",
      description: "Valid user UUID is required to update a profile.",
      variant: "destructive",
    });
    return false;
  }

  const normalized = {
    display_name: normalizeOptionalField(display_name),
    phone_number: normalizeOptionalField(phone_number),
    location: normalizeOptionalField(location),
    bio: normalizeOptionalField(bio),
  };

  if (
    (normalized.display_name && normalized.display_name.length > 200) ||
    (normalized.phone_number && normalized.phone_number.length > 200) ||
    (normalized.location && normalized.location.length > 200) ||
    (normalized.bio && normalized.bio.length > 2000)
  ) {
    toast({
      title: "Invalid Input",
      description: "Profile field exceeds maximum allowed length.",
      variant: "destructive",
    });
    return false;
  }

  try {
    const { data: sessionData, error: sessionError } = await supabaseClient.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (sessionError || !accessToken) {
      toast({
        title: "Authentication Required",
        description: "Please sign in again before updating user profiles.",
        variant: "destructive",
      });
      return false;
    }

    const { data, error } = await supabaseClient.functions.invoke("update-user-profile", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: {
        targetUserId,
        ...normalized,
      },
    });

    if (error || !data?.success) {
      let message = "Failed to update profile.";
      if (typeof data?.error === "string" && data.error.trim()) {
        message = data.error;
      } else if (error && typeof error === "object") {
        const errObj = error as {
          message?: string;
          context?: { json?: () => Promise<{ error?: string }> };
        };
        try {
          const ctxBody = await errObj.context?.json?.();
          if (ctxBody?.error) message = ctxBody.error;
          else if (errObj.message) message = errObj.message;
        } catch {
          if (errObj.message) message = errObj.message;
        }
      }
      toast({ title: "Error", description: message, variant: "destructive" });
      return false;
    }

    onSaved();
    await refreshUsers();
    toast({ title: "Success", description: "User profile updated." });
    return true;
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to update profile.";
    toast({ title: "Error", description: message, variant: "destructive" });
    return false;
  }
}
