import { defineConfig } from "@hey-api/openapi-ts";

export default defineConfig({
  input: process.env.OPENAPI_SCHEMA_URL ?? "http://127.0.0.1:8000/openapi.json",
  output: "src/api/generated",
  plugins: [
    { name: "@hey-api/client-fetch", baseUrl: false },
    "@hey-api/typescript",
    "@hey-api/sdk",
    "zod",
  ],
});
