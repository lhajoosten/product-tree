import { useState } from "react";

import { classifyFailure } from "./api/failure";
import { healthApiGet } from "./api/generated/sdk.gen";
import { zHealthStatus } from "./api/generated/zod.gen";

const healthMessages = {
  idle: "",
  checking: "Checking API health…",
  healthy: "API is healthy.",
  rejected: "The API rejected the health check.",
  timeout: "The API request timed out.",
  malformed: "The API returned an invalid response.",
  network: "API is unavailable.",
};

export default function App() {
  const [health, setHealth] = useState<keyof typeof healthMessages>("idle");

  async function checkHealth() {
    setHealth("checking");

    try {
      const { data, error, response } = await healthApiGet({
        throwOnError: false,
        signal: AbortSignal.timeout(5000),
      });
      if (error !== undefined) {
        setHealth(classifyFailure(error, response).kind);
        return;
      }
      const result = zHealthStatus.safeParse(data);
      setHealth(
        result.success && result.data.code === 200 && result.data.status === "ok"
          ? "healthy"
          : "malformed",
      );
    } catch (error) {
      setHealth(classifyFailure(error).kind);
    }
  }

  return (
    <main className="min-h-screen bg-neutral-950 p-10 text-neutral-100">
      <h1 className="text-3xl font-semibold">Product Tree</h1>

      <p className="mt-2 text-neutral-400">Your workspace is ready.</p>

      <button
        type="button"
        className="mt-6 text-orange-300 hover:underline disabled:opacity-70"
        disabled={health === "checking"}
        onClick={() => void checkHealth()}
      >
        Check API health
      </button>
      <output className="mt-2 block text-neutral-300">{healthMessages[health]}</output>
    </main>
  );
}
