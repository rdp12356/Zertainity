import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import viteCompression from "vite-plugin-compression";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // Vite embeds VITE_* values in public JavaScript. Reject privileged values before bundling.
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("VITE_") || !value) continue;
    if (/(?:SECRET|PASSWORD|SERVICE_ROLE|PRIVATE_KEY|ACCESS_TOKEN|CLIENT_SECRET|API_KEY)/i.test(name) ||
        /^(?:sb_secret_|sk-proj-|sk-or-v1-|nvapi-|gh[pousr]_|-----BEGIN .*PRIVATE KEY)/.test(value)) {
      throw new Error("Unsafe frontend environment variable: " + name);
    }
    if (name === "VITE_SUPABASE_PUBLISHABLE_KEY" && !value.startsWith("sb_publishable_")) {
      let role = "";
      try { role = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8")).role; } catch { /* Invalid JWT is rejected below. */ }
      if (role !== "anon") throw new Error("Frontend Supabase key must be publishable or anon");
    }
  }
  const basePath = env.VITE_BASE_PATH || "/";

  return {
    base: basePath,
    server: {
      host: true,
      port: 8080,
      allowedHosts: (env.VITE_DEV_ALLOWED_HOSTS || '').split(',').map(host => host.trim()).filter(Boolean),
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
      sourcemap: false,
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
