import { defineConfig } from "@playwright/test";

const baseURL = "http://localhost:4179";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.pw.ts",
  use: { baseURL, browserName: "chromium" },
  webServer: {
    command: "pnpm preview --host 127.0.0.1 --port 4179 --strictPort",
    url: baseURL,
  },
});
