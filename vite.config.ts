import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import viteCompression from "vite-plugin-compression";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const basePath = env.VITE_BASE_PATH || "/";
  // Preview builds must not silently authenticate against the production database.
  // Keep the UI preview usable, but suppress all backend calls until an isolated
  // project is configured. CI uses placeholder credentials and is unaffected.
  const preview = (process.env.CF_PAGES === "1" && process.env.CF_PAGES_BRANCH !== "main") ||
    process.env.VERCEL_ENV === "preview";
  let previewBackendBlocked = false;
  if (preview) {
    try {
      const url = new URL(process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || "");
      previewBackendBlocked = url.hostname.toLowerCase() === "lsnhzyknfuufscnpixve.supabase.co";
    } catch { previewBackendBlocked = true; }
  }

  // Standalone staging page is absent from ordinary/production builds.
  const stagingAuthHost = process.env.VERCEL_URL || "";
  const stagingAuthPage = process.env.VERCEL_ENV === "preview" &&
    process.env.VERCEL_GIT_COMMIT_REF === "staging/multi-cloud-policy-pilot" &&
    process.env.VITE_AUTH_STAGING_ENABLED === "true" &&
    /^zertainity-[a-z0-9-]+-johans-projects-8eb6501a\.vercel\.app$/.test(stagingAuthHost) &&
    /^sb_publishable_[a-zA-Z0-9_-]+$/.test(process.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY || "");

  return {
    base: basePath,
    define: {
      ...(previewBackendBlocked ? {
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(""),
        "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(""),
      } : {}),
      "import.meta.env.VITE_AUTH_STAGING_HOST": JSON.stringify(stagingAuthPage ? stagingAuthHost : ""),
      "import.meta.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY": JSON.stringify(stagingAuthPage ? process.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY : ""),
    },
    server: {
      host: "127.0.0.1",
      port: 8080,
      watch: {
        ignored: ["**/*.exe", "**/cloudflared*"],
      },
    },
    plugins: [
      react(),
      viteCompression({ algorithm: "brotliCompress", ext: ".br" }),
      viteCompression({ algorithm: "gzip", ext: ".gz" }),
      {
        name: 'html-transform',
        transformIndexHtml(html) {
          return html.replace(/<script type="module"/g, '<script data-cfasync="false" type="module"');
        },
      }
    ],
    resolve: {
      alias: {
        "@": path.resolve(process.cwd(), "./src"),
      },
    },
    build: {
      chunkSizeWarningLimit: 900,
      minify: "terser",
      terserOptions: {
        compress: {
          drop_console: true,
          drop_debugger: true,
        },
      },
      modulePreload: {
        polyfill: true,
      },
      rollupOptions: {
        ...(stagingAuthPage ? { input: { main: path.resolve(process.cwd(), 'index.html'), stagingAuth: path.resolve(process.cwd(), 'staging-auth.html') } } : {}),
        output: {
          manualChunks(id) {
            if (id.includes("node_modules")) {
              if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/") || id.includes("/node_modules/react-router")) {
                return "react-vendor";
              }
              if (id.includes("@supabase/supabase-js")) {
                return "supabase-vendor";
              }
              if (id.includes("recharts")) {
                return "charts-vendor";
              }
              if (id.includes("framer-motion")) {
                return "motion-vendor";
              }
              if (id.includes("react-markdown")) {
                return "markdown-vendor";
              }
              if (id.includes("@tanstack/react-query")) {
                return "query-vendor";
              }
              if (id.includes("react-hook-form") || id.includes("zod") || id.includes("@hookform/resolvers")) {
                return "form-vendor";
              }
              if (id.includes("lucide-react") || id.includes("clsx") || id.includes("tailwind-merge")) {
                return "ui-vendor";
              }
            }
          },
        },
      },
    },
  };
});
