import path from "path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API = process.env.YARD_API ?? "http://localhost:8787";

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: true,
    port: 8080,
    hmr: { overlay: false },
    // The yard backend (server/) serves REST on /api and the live feed on /ws.
    proxy: {
      // the indoor tracker and its live link are served by the yard server
      "/tracker": { target: API, changeOrigin: true },
      "/imu-ws": { target: API.replace(/^http/, "ws"), ws: true, changeOrigin: true, xfwd: true },
      "/api": { target: API, changeOrigin: true, xfwd: true },
      "/ws": { target: API.replace(/^http/, "ws"), ws: true, changeOrigin: true },
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@shared": path.resolve(__dirname, "../shared/src/index.ts"),
    },
  },
  build: { chunkSizeWarningLimit: 1500 },
  envPrefix: ["VITE_"],
}));
