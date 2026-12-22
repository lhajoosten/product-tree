import { fileURLToPath } from "node:url";
import { createLogger } from "vite";
import { redactGitHubCallback } from "./vite-log.ts";
import { watchBones } from "./e2e/watchBones.ts";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const logger = createLogger();
const logError = logger.error.bind(logger);
logger.error = (message, options) => logError(redactGitHubCallback(message), options);

export default defineConfig({
  customLogger: logger,
  plugins: [tanstackRouter({ autoCodeSplitting: true }), react(), tailwindcss(), watchBones()],

  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },

  // The capture-only entry is loaded dynamically. Discover it before the first navigation.
  optimizeDeps: { include: ["boneyard-js"] },

  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },

  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
    },
  },
});
