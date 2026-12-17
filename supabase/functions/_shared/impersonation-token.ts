/** Tokens have 256 bits of entropy; only their SHA-256 digest is stored. */
const toHex = (bytes: Uint8Array): string => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
export function newImpersonationToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function hashImpersonationToken(token: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
}
