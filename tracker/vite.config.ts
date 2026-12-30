import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Built once and served by the Portwise server at /tracker/ (phones over https, the dashboard on the computer).
export default defineConfig({ base: "/tracker/", plugins: [react()], build: { chunkSizeWarningLimit: 800 } });
