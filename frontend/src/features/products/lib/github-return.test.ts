import { beforeEach, describe, expect, it } from "vitest";
import {
  githubAuthorizationUrl,
  hasGitHubReturned,
  rememberGitHubReturn,
  takeGitHubReturn,
} from "./github-return";

const account = "01912345-1234-7123-8123-123456789abd";
const path = {
  workspace_id: "01912345-1234-7123-8123-123456789abc",
  product_id: "01912345-1234-7123-8123-123456789abf",
};

describe("GitHub authorization return", () => {
  beforeEach(() => sessionStorage.clear());

  it("restores only the initiating account and product once", () => {
    rememberGitHubReturn(account, path);
    expect(takeGitHubReturn(account)).toEqual({
      account,
      workspace: path.workspace_id,
      product: path.product_id,
    });
    expect(takeGitHubReturn(account)).toBeNull();
    expect(hasGitHubReturned(account, path)).toBe(true);
    expect(hasGitHubReturned("01912345-1234-7123-8123-123456789abe", path)).toBe(false);
  });

  it("rejects a different account and unsafe authorization redirects", () => {
    rememberGitHubReturn(account, path);
    expect(takeGitHubReturn("01912345-1234-7123-8123-123456789abe")).toBeNull();
    expect(takeGitHubReturn(account)).toBeNull();
    expect(() => githubAuthorizationUrl("https://evil.example/login/oauth/authorize")).toThrow(
      "GitHub authorization is unavailable.",
    );
    expect(() =>
      githubAuthorizationUrl(
        "https://github.com/login/oauth/authorize?redirect_uri=https%3A%2F%2Fevil.example&state=x&code_challenge_method=S256",
      ),
    ).toThrow("GitHub authorization is unavailable.");
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("redirect_uri", window.location.origin + "/api/github/oauth/callback");
    url.searchParams.set("state", "fixture");
    url.searchParams.set("code_challenge", "fixture-challenge");
    url.searchParams.set("code_challenge_method", "S256");
    expect(githubAuthorizationUrl(url.href)).toBe(url.href);
    url.searchParams.append("code_challenge_method", "plain");
    expect(() => githubAuthorizationUrl(url.href)).toThrow("GitHub authorization is unavailable.");
  });
});
