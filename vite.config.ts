import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import viteCompression from "vite-plugin-compression";
import { hostedAuthBuild } from "./infra/multi-cloud-pilot/hosting-auth-build";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const basePath = env.VITE_BASE_PATH || "/";
  // Fail closed on preview and misconfigured hosted production builds.
  const authBuild = hostedAuthBuild({ ...env, ...process.env },
    process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || "",
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || "");
  const previewBackendBlocked = authBuild.blocked;
  const stagingAuthPage = authBuild.stagingPage;
  const stagingAuthHost = authBuild.host;

  return {
    base: basePath,
    define: {
      ...(previewBackendBlocked ? {
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(""),
        "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(""),
      } : {}),
      "import.meta.env.VITE_AUTH_STAGING_HOST": JSON.stringify(stagingAuthPage ? stagingAuthHost : ""),
      "import.meta.env.VITE_AUTH_STAGING_PUBLISHABLE_KEY": JSON.stringify(authBuild.stagingKey),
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
