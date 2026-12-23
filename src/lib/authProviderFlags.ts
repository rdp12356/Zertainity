// Only enable additional OAuth providers after configuring and verifying them.
export const authProviderFlags = {
  microsoft: import.meta.env.VITE_AUTH_MICROSOFT_ENABLED === "true",
  apple: import.meta.env.VITE_AUTH_APPLE_ENABLED === "true",
};
