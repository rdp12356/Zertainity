const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ToastFn {
  (opts: { title: string; description?: string; variant?: "default" | "destructive" }): unknown;
}

export interface AdminDeleteSupabaseLike {
  auth: {
    getSession: () => Promise<{
      data: { session: { access_token?: string } | null };
      error: { message?: string } | null;
    }>;
  };
  functions: {
    invoke: (
      fnName: string,
      opts: { headers: Record<string, string>; body: { userId: string } }
    ) => Promise<{ data: { success?: boolean; error?: string } | null; error: unknown }>;
  };
}

export interface DeleteAdminUserParams {
  uid: string;
  email: string;
  supabaseClient: AdminDeleteSupabaseLike;
  onUserRemoved: (uid: string) => void;
  refreshUsers: () => Promise<void>;
  toast: ToastFn;
}

/**
 * Invokes the privileged `delete-user` Edge Function using the canonical `{ userId }`
 * contract and updates UI state / notifications only after confirmed deletion.
 */
export async function deleteAdminUser({
  uid,
  email,
  supabaseClient,
  onUserRemoved,
  refreshUsers,
  toast,
}: DeleteAdminUserParams): Promise<boolean> {
  if (!UUID_PATTERN.test(uid)) {
    toast({
      title: "Deletion Failed",
      description: "Valid user UUID is required to delete an account.",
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
        description: "Please sign in again before deleting users.",
        variant: "destructive",
      });
      return false;
    }

    const { data, error } = await supabaseClient.functions.invoke("delete-user", {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { userId: uid },
    });

    if (error || !data?.success) {
      let message = "Failed to delete user.";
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
      toast({ title: "Deletion Failed", description: message, variant: "destructive" });
      return false;
    }

    onUserRemoved(uid);
    await refreshUsers();
    toast({ title: "User Deleted", description: `${email} removed from Supabase.` });
    return true;
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to delete user.";
    toast({ title: "Deletion Failed", description: message, variant: "destructive" });
    return false;
  }
}
