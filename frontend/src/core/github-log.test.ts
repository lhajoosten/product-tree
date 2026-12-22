import { describe, expect, it } from "vitest";
import { redactGitHubCallback } from "../../vite-log";

describe("GitHub callback diagnostics", () => {
  it("removes callback query parameters without changing other errors", () => {
    expect(
      redactGitHubCallback(
        "proxy error: /api/github/oauth/callback?state=fixture&code=fixture\nconnection failed",
      ),
    ).toBe("proxy error: /api/github/oauth/callback?[redacted]\nconnection failed");
    expect(redactGitHubCallback("proxy error: /api/health?view=summary")).toBe(
      "proxy error: /api/health?view=summary",
    );
  });
});
