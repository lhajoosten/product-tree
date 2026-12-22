import { z } from "zod";
import type { GitHubPath } from "@/api/github-connection";

const key = "product-tree.github-consent-return";
const returnedKey = "product-tree.github-consent-returned";
const targetSchema = z.object({ account: z.uuid(), workspace: z.uuid(), product: z.uuid() });

export function rememberGitHubReturn(account: string, path: GitHubPath) {
  const target = targetSchema.parse({
    account,
    workspace: path.workspace_id,
    product: path.product_id,
  });
  sessionStorage.setItem(key, JSON.stringify(target));
}

export function takeGitHubReturn(account: string) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const result = targetSchema.safeParse(JSON.parse(raw));
    if (!result.success || result.data.account !== account) return null;
    sessionStorage.setItem(returnedKey, JSON.stringify(result.data));
    return result.data;
  } catch {
    return null;
  }
}

function hasCallback(url: URL) {
  return (
    url.searchParams.getAll("redirect_uri").length === 1 &&
    url.searchParams.get("redirect_uri") === window.location.origin + "/api/github/oauth/callback"
  );
}

function hasChallenge(url: URL) {
  return (
    url.searchParams.getAll("state").length === 1 &&
    !!url.searchParams.get("state") &&
    url.searchParams.getAll("code_challenge").length === 1 &&
    !!url.searchParams.get("code_challenge") &&
    url.searchParams.getAll("code_challenge_method").length === 1 &&
    url.searchParams.get("code_challenge_method") === "S256"
  );
}

export function githubAuthorizationUrl(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/login/oauth/authorize" ||
    !hasCallback(url) ||
    !hasChallenge(url)
  ) {
    throw new Error("GitHub authorization is unavailable.");
  }
  return url.href;
}

export function hasGitHubReturned(account: string, path: GitHubPath) {
  try {
    const raw = sessionStorage.getItem(returnedKey);
    if (!raw) return false;
    const target = targetSchema.safeParse(JSON.parse(raw));
    return (
      target.success &&
      target.data.account === account &&
      target.data.workspace === path.workspace_id &&
      target.data.product === path.product_id
    );
  } catch {
    return false;
  }
}

export function clearGitHubReturned() {
  try {
    sessionStorage.removeItem(returnedKey);
  } catch {
    // Unavailable browser storage must not block product settings.
  }
}
