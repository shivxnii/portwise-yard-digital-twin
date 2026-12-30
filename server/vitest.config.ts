import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@shared": path.resolve(__dirname, "../shared/src/index.ts") } },
  test: {
    // the suite runs against the demo simulator unless a test asks for live
    env: { YARD_MODE: "sim" }, include: ["test/**/*.test.ts"], testTimeout: 120_000, hookTimeout: 120_000 },
});
