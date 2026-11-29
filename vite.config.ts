import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/

export default defineConfig(({ mode }) => {
  const loadedEnv = loadEnv(mode, process.cwd(), "");
  const resolvedSupabaseUrl =
    process.env.VITE_SUPABASE_URL ||
    loadedEnv.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    loadedEnv.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    loadedEnv.NEXT_PUBLIC_SUPABASE_URL ||
    "";
  const resolvedSupabaseAnonKey =
    process.env.VITE_SUPABASE_ANON_KEY ||
    loadedEnv.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    loadedEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    loadedEnv.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    loadedEnv.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    loadedEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";

  const define: Record<string, string> = {};
  if (resolvedSupabaseUrl) {
    define["import.meta.env.VITE_SUPABASE_URL"] = JSON.stringify(resolvedSupabaseUrl);
  }
  if (resolvedSupabaseAnonKey) {
    define["import.meta.env.VITE_SUPABASE_ANON_KEY"] = JSON.stringify(resolvedSupabaseAnonKey);
  }

  return {
  base: "./",
  define,
  plugins: [
    react(),
    VitePWA({
      disable: true,
      registerType: "autoUpdate",
      includeAssets: ["icons/favicon.svg"],
      manifest: {
        name: "Club Youniverse",
        short_name: "Club Youniverse",
        description: "24/7 AI Radio Experience",
        theme_color: "#000000",
        background_color: "#000000",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/icons/icon-192.svg",
            sizes: "192x192",
            type: "image/svg+xml"
          },
          {
            src: "/icons/icon-192.svg",
            sizes: "512x512",
            type: "image/svg+xml"
          }
        ]
      }
    })
  ],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR !== "true",
    watch: process.env.DISABLE_HMR === "true" ? null : {},
  },
  };
});
