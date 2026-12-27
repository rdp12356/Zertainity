import type { UserAttributes } from "@supabase/supabase-js";

export type PasswordInput = { current: string; next: string; confirmation: string; nonce?: string };
type Account = { id: string; identities?: readonly { provider: string }[]; is_anonymous?: boolean };
type FailureCode = "invalid" | "account-changed" | "provider-managed" | "reauthentication-needed" | "failed";
export type PasswordResult = { ok: true } | { ok: false; code: FailureCode };
type AuthAdapter = {
  getUser: () => Promise<{ data: { user: Account | null }; error: unknown }>;
  updateUser: (attributes: UserAttributes) => Promise<{ error: { code?: string } | null }>;
};

export function validatePassword(input: PasswordInput): string | null {
  if (!input.current) return "Enter your current password.";
  if (input.next.length < 12) return "Use at least 12 characters.";
  if (input.next !== input.confirmation) return "Passwords do not match.";
  if (input.current === input.next) return "Choose a different password.";
  return null;
}

// Current password enforcement is ultimately a Supabase server configuration.
// Never implement a cross-provider credential retry or use an admin API here.
export async function changeAccountPassword(
  auth: AuthAdapter, expectedId: string, input: PasswordInput,
): Promise<PasswordResult> {
  if (validatePassword(input)) return { ok: false, code: "invalid" };
  try {
    const { data, error } = await auth.getUser();
    if (error || !data.user || data.user.id !== expectedId || data.user.is_anonymous) return { ok: false, code: "account-changed" };
    if (!data.user.identities?.some(identity => identity.provider === "email")) return { ok: false, code: "provider-managed" };
    const { error: updateError } = await auth.updateUser({
      current_password: input.current,
      password: input.next,
      ...(input.nonce ? { nonce: input.nonce } : {}),
    });
    if (updateError) return {
      ok: false,
      code: updateError.code === "reauthentication_needed" || updateError.code === "reauthentication_not_valid"
        ? "reauthentication-needed" : "failed",
    };
    return { ok: true };
  } catch {
    return { ok: false, code: "failed" };
  }
}
