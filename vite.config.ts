import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import viteCompression from "vite-plugin-compression";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // A VITE_ variable is intentionally public. Fail the build rather than embed a secret.
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("VITE_") || !value) continue;
    if (/(?:SECRET|PASSWORD|PRIVATE_KEY|SERVICE_ROLE|ACCESS_TOKEN|API_TOKEN)/i.test(name) || value.startsWith("sb_secret_")) {
      throw new Error("Unsafe public environment variable: " + name);
    }
    if (value.startsWith("eyJ")) {
      let role: unknown;
      try { role = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8")).role; }
      catch { throw new Error("Invalid public JWT environment variable: " + name); }
      if (role !== "anon") throw new Error("Non-anonymous JWT in public environment variable: " + name);
    }
  }
  const basePath = env.VITE_BASE_PATH || "/";

  return {
    base: basePath,
    server: {
      host: true,
      port: 8080,
      allowedHosts: (env.DEV_ALLOWED_HOSTS || '').split(',').map((host) => host.trim()).filter(Boolean),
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
        output: {
          manualChunks(id) {
            if (id.includes("node_modules")) {
              if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/") || id.includes("/node_modules/react-router")) {
                return "react-vendor";
              }
              if (id.includes("@supabase/supabase-js")) {
                return "supabase-vendor";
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
