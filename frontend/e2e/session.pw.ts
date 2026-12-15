import { generateKeyPairSync, randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

import type {
  ApiFailure,
  Role,
  SessionSummary,
  WorkspaceSummary,
} from "../src/api/generated/types.gen";

const workspaceId = "01912345-1234-7123-8123-123456789abc";
const firstAccount = "01912345-1234-7123-8123-123456789abd";
const secondAccount = "01912345-1234-7123-8123-123456789abe";
const requestId = "01912345-1234-7123-8123-123456789abf";
const workspacePath = `/api/workspaces/${workspaceId}`;

async function enablePasskey(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const { privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { type: "pkcs8", format: "der" },
    publicKeyEncoding: { type: "spki", format: "der" },
  });
  await cdp.send("WebAuthn.addCredential", {
    authenticatorId,
    credential: {
      credentialId: randomBytes(32).toString("base64"),
      privateKey: privateKey.toString("base64"),
      isResidentCredential: true,
      rpId: "localhost",
      userHandle: randomBytes(16).toString("base64"),
      signCount: 0,
    },
  });
}

function problem(
  route: Route,
  status: number,
  code: Exclude<ApiFailure["code"], "validation_error">,
) {
  return route.fulfill({
    status,
    json: { code, detail: "Fixture refusal", request_id: requestId } satisfies ApiFailure,
  });
}

async function fixture(page: Page) {
  const state: {
    account: string;
    role: Role;
    name: string;
    member: boolean;
    freshlyVerified: boolean;
    renames: string[];
    invitationAttempts: number;
  } = {
    account: firstAccount,
    role: "owner",
    name: "Design workspace",
    member: true,
    freshlyVerified: true,
    renames: [],
    invitationAttempts: 0,
  };

  function workspace(): WorkspaceSummary {
    return { id: workspaceId, name: state.name, role: state.role };
  }

  await enablePasskey(page);

  await page.route(/\/api\/auth\/(sign-in|reauthentication)\/options$/, (route) =>
    route.fulfill({
      json: {
        ceremony_id: requestId,
        public_key_json: JSON.stringify({
          challenge: randomBytes(32).toString("base64url"),
          rpId: "localhost",
          userVerification: "required",
        }),
      },
    }),
  );

  await page.route(/\/api\/auth\/(sign-in|reauthentication)\/verify$/, async (route) => {
    const body: unknown = route.request().postDataJSON();
    expect(body).toEqual({ ceremony_id: requestId, credential_json: expect.any(String) });
    state.freshlyVerified = true;
    await route.fulfill({
      status: 204,
      headers: { "Set-Cookie": "pt_session=browser; HttpOnly; Path=/; SameSite=Lax" },
    });
  });

  async function signedIn(route: Route) {
    const headers = await route.request().allHeaders();
    return new Headers(headers).get("cookie")?.includes("pt_session=browser") ?? false;
  }

  await page.route("**/api/auth/session", async (route) => {
    if (!(await signedIn(route))) return problem(route, 401, "authentication_required");
    const data: SessionSummary = {
      account: { id: state.account, name: "Workspace owner" },
      workspaces: state.member ? [workspace()] : [],
      freshly_verified: state.freshlyVerified,
    };
    return route.fulfill({ json: data });
  });

  await page.route(`**${workspacePath}`, async (route) => {
    const writing = route.request().method() === "PATCH";
    if (writing) {
      const body: unknown = route.request().postDataJSON();
      if (
        typeof body !== "object" ||
        body === null ||
        !("name" in body) ||
        typeof body.name !== "string"
      ) {
        throw new Error("Expected a workspace name from the generated client.");
      }
      state.renames.push(body.name);
    }
    if (!(await signedIn(route))) return problem(route, 401, "authentication_required");
    if (!state.member) return problem(route, 404, "workspace_resource_not_found");
    if (writing) {
      if (state.role === "viewer") return problem(route, 403, "permission_denied");
      state.name = state.renames.at(-1) ?? state.name;
    }
    return route.fulfill({ json: workspace() });
  });

  await page.route(`**${workspacePath}/members`, async (route) => {
    if (state.role !== "owner") return problem(route, 403, "permission_denied");
    return route.fulfill({ json: [] });
  });

  await page.route(`**${workspacePath}/invitations`, async (route) => {
    state.invitationAttempts += 1;
    if (!(await signedIn(route))) return problem(route, 401, "authentication_required");
    if (state.role !== "owner") return problem(route, 403, "permission_denied");
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    return route.fulfill({ status: 201, json: { token: randomBytes(32).toString("base64url") } });
  });

  return state;
}

async function openWorkspace(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.getByRole("link", { name: "Design workspace" }).click();
  await expect(page.getByRole("heading", { name: "Design workspace" })).toBeVisible();
}

test("recovers an expired session without replaying the unfinished write", async ({ page }) => {
  const state = await fixture(page);
  await openWorkspace(page);
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Unsaved workspace name");
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
  await expect(page.getByText(`Request ID ${requestId}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Design workspace" })).toHaveCount(0);

  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("textbox", { name: "Workspace name" })).toHaveValue(
    "Unsaved workspace name",
  );
  expect(state.renames).toEqual(["Unsaved workspace name"]);

  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(page.getByRole("heading", { name: "Unsaved workspace name" })).toBeVisible();
  expect(state.renames).toEqual(["Unsaved workspace name", "Unsaved workspace name"]);
});

test("clears the previous account's draft when a different account signs in", async ({ page }) => {
  const state = await fixture(page);
  await openWorkspace(page);
  await page.getByRole("textbox", { name: "Workspace name" }).fill("First account's draft");
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();

  state.account = secondAccount;
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("textbox", { name: "Workspace name" })).toHaveValue(
    "Design workspace",
  );
  expect(state.renames).toEqual(["First account's draft"]);
});

test("offers fresh verification and refreshes access after a role change", async ({ page }) => {
  const state = await fixture(page);
  await openWorkspace(page);
  state.freshlyVerified = false;
  await page.getByLabel("Invitation role").selectOption("editor");
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await page.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(page.getByText("Passkey verified. Submit your change again.")).toBeVisible();
  expect(state.invitationAttempts).toBe(1);
  await expect(page.getByLabel("Invitation role")).toHaveValue("editor");
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await expect(page.getByLabel("Invitation code", { exact: true })).toBeVisible();

  state.role = "viewer";
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await expect(page.getByText("viewer", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(
    "You no longer have permission for this action.",
  );
  await expect(page.getByText(`Request ID ${requestId}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Issue invitation" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Verify with a passkey" })).toHaveCount(0);
  state.member = false;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
});

for (const width of [320, 1000]) {
  test(`signs in from a shared link and preserves keyboard navigation at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 764 });
    await fixture(page);
    await page.goto(`/workspaces/${workspaceId}`);
    const heading = page.getByRole("heading", { name: "Sign in to Product Tree" });
    await expect(heading).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByRole("link", { name: "Can’t use your passkey?" })).toHaveAttribute(
      "href",
      "/recover",
    );
    await page.getByRole("link", { name: "Use an invitation or setup code" }).click();
    await expect(page).toHaveURL("/enroll");
    await page.goBack();
    await expect(heading).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Design workspace" })).toBeVisible();
  });
}

test("waits for user action, blocks duplicate prompts and allows retry after cancellation", async ({
  page,
}) => {
  await fixture(page);
  let prompts = 0;
  await page.route("**/api/auth/sign-in/options", async (route) => {
    prompts++;
    await expect(page.getByRole("button", { name: "Signing in…" })).toBeDisabled();
    await route.fallback();
  });
  await page.addInitScript(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = async () => {
      navigator.credentials.get = get;
      throw new DOMException("Canceled", "NotAllowedError");
    };
  });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sign in with a passkey" });
  await expect(button).toBeVisible();
  expect(prompts).toBe(0);
  await button.click();
  await expect(page.getByRole("alert")).toContainText(/canceled or timed out.*try again/i);
  expect(prompts).toBe(1);
  await button.click();
  await expect(page.getByRole("heading", { name: "Workspaces" })).toBeVisible();
  expect(prompts).toBe(2);
});

test("offers a next step when passkeys are unavailable", async ({ page }) => {
  await fixture(page);
  await page.addInitScript(() =>
    Object.defineProperty(window, "PublicKeyCredential", { value: undefined }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("alert")).toContainText("HTTPS");
});

test("keeps inaccessible deep links private", async ({ page }) => {
  const state = await fixture(page);
  state.member = false;
  await page.goto(`/workspaces/${workspaceId}`);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByText(state.name)).toHaveCount(0);
});

test("offers no draft actions when edits are reverted before expiry", async ({ page }) => {
  const state = await fixture(page);
  await openWorkspace(page);
  await page.getByLabel("Invitation role").selectOption("editor");
  await page.getByLabel("Invitation role").selectOption("viewer");
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeFocused();
  await expect(page.getByText(/draft/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("heading", { name: state.name })).toBeVisible();
  expect(state.invitationAttempts).toBe(1);
});

test("discards a draft and replaces the protected history entry", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 764 });
  const state = await fixture(page);
  await openWorkspace(page);
  await page.getByLabel("Workspace name").fill("Private draft");
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(page.getByText(/same account/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "Discard draft and leave" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.getByRole("link", { name: state.name }).click();
  await expect(page.getByLabel("Workspace name")).toHaveValue(state.name);
  expect(state.renames).toEqual(["Private draft"]);
});
