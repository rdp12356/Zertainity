// Only enable additional OAuth providers after configuring and verifying them.
export const authProviderFlags = {
  microsoft: import.meta.env.VITE_AUTH_MICROSOFT_ENABLED === "true",
  apple: import.meta.env.VITE_AUTH_APPLE_ENABLED === "true",
  // Staging-only until the hosted project enforces the same CAPTCHA configuration.
  captchaRequired: import.meta.env.VITE_AUTH_CAPTCHA_ENABLED === "true" &&
    import.meta.env.VITE_SUPABASE_URL?.trim() === "https://ukkqhhwsshbathamszbi.supabase.co",
  captchaSiteKey: import.meta.env.VITE_AUTH_TURNSTILE_SITE_KEY?.trim(),
  // Display status only on the isolated pilot project, never enable new sign-in routes.
  pilotMethods: import.meta.env.VITE_AUTH_PILOT_STATUS_ENABLED === "true" &&
    import.meta.env.VITE_SUPABASE_URL?.trim() === "https://ukkqhhwsshbathamszbi.supabase.co",
};
