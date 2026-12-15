import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixture, problem, requestId, secondAccount } from "./identity";

const code = "Ab_-" + "x".repeat(39);
const accepted = "Invitation accepted. Choose a workspace to open.";

async function pasteCode(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((value) => navigator.clipboard.writeText(value), code);
  await page.keyboard.press("Control+v");
}

async function joining(page: Page, failRefresh = false) {
  const state = await fixture(page);
  let submissions = 0;
  let registrations = 0;
  await page.route("**/api/auth/registration/**", (route) => {
    registrations++;
    return route.abort();
  });
  await page.route("**/api/workspaces/accept-invitation", async (route) => {
    submissions++;
    expect(route.request().postDataJSON()).toEqual({ token: code });
    expect((await route.request().allHeaders()).cookie).toContain("pt_session=browser");
    state.joined.push({ id: requestId, name: "Cedar Collective", role: "viewer" });
    if (failRefresh)
      await page.route("**/api/auth/session", (r) => problem(r, 500, "database_error"), {
        times: 1,
      });
    await route.fulfill({ status: 204 });
  });
  return () => {
    expect(submissions).toBe(1);
    expect(registrations).toBe(0);
  };
}

test("existing account confirms membership and can back out before joining", async ({ page }) => {
  const verify = await joining(page);
  await page.goto("/enroll");
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByText("Signed in as Workspace owner")).toBeVisible();
  await page.getByLabel("Invitation code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cedar Collective")).toHaveCount(0);
  await page.getByRole("link", { name: "Join with a code" }).click();
  await expect(page.getByLabel("Invitation code", { exact: true })).toHaveValue("");
  await page.getByLabel("Invitation code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByText(accepted)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "Cedar Collective" })).toContainText(
    "viewer",
  );
  await expect(page.getByRole("listitem").filter({ hasText: "Design workspace" })).toContainText(
    "owner",
  );
  verify();
});

test("retries only the membership read after acceptance", async ({ page }) => {
  const verify = await joining(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.getByRole("link", { name: "Join with a code" }).click();
  await page.getByLabel("Invitation code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByLabel("Invitation code", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: "Cedar Collective" })).toBeVisible();
  verify();
});

async function registration(page: Page) {
  const state = await fixture(page, false);
  let prompts = 0;
  await page.route("**/api/auth/sign-in/options", (route) => {
    prompts++;
    return route.fallback();
  });
  await page.route("**/api/auth/registration/options", (route) => {
    expect(route.request().postDataJSON()).toEqual({ token: code, name: "Maya Chen" });
    return route.fulfill({
      json: {
        ceremony_id: requestId,
        public_key_json: JSON.stringify({
          challenge: randomBytes(32).toString("base64url"),
          rp: { id: "localhost", name: "Product Tree" },
          user: {
            id: randomBytes(16).toString("base64url"),
            name: "Maya",
            displayName: "Maya Chen",
          },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
        }),
      },
    });
  });
  await page.route("**/api/auth/registration/verify", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      ceremony_id: requestId,
      credential_json: expect.any(String),
    });
    return route.fulfill({ status: 204 });
  });
  return { state, prompts: () => prompts };
}

for (const [width, name, role] of [
  [1000, "Personal workspace", "owner"],
  [390, "Cedar Collective", "editor"],
] as const) {
  test(`creates a passkey and waits for explicit sign-in as ${role}`, async ({ page }) => {
    const { state, prompts } = await registration(page);
    state.name = name;
    state.role = role;
    await page.setViewportSize({ width, height: 764 });
    await page.goto("/enroll");
    const tree = page.getByAltText(/Product → Release/);
    if (width === 1000) {
      await expect(tree).toBeVisible();
      await tree.evaluate((image) => {
        if (!(image instanceof HTMLImageElement)) throw new Error("Missing product tree image");
        return image.decode();
      });
    } else await expect(tree).toBeHidden();
    const input = page.getByLabel("Invitation or setup code", { exact: true });
    await page.getByRole("link", { name: "Sign in to join" }).focus();
    await page.keyboard.press("Tab");
    await expect(input).toBeFocused();
    await pasteCode(page);
    await expect(input).toHaveAttribute("type", "password");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(input).toHaveAttribute("type", "text");
    await expect(input).toHaveValue(code);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Display name")).toBeFocused();
    await page.keyboard.type("Maya Chen");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Passkey saved" })).toBeFocused();
    expect(prompts()).toBe(0);
    expect(page.url()).not.toContain(code);
    expect(
      await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state])),
    ).not.toContain(code);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText(role);
    expect(prompts()).toBe(1);
  });
}

test("distinguishes incomplete and rejected codes, throttling, network failure and cancellation", async ({
  page,
}) => {
  await registration(page);
  await page.addInitScript(() => {
    navigator.credentials.create = async () => {
      throw new DOMException("Canceled", "NotAllowedError");
    };
  });
  await page.goto("/enroll");
  const input = page.getByLabel("Invitation or setup code", { exact: true });
  const submit = page.getByRole("button", { name: "Create passkey" });
  await input.fill("Ab");
  await page.getByLabel("Display name").fill("Maya Chen");
  await submit.click();
  await expect(input).toHaveAccessibleDescription(/43/);
  await input.fill(code);
  await page.route(
    "**/api/auth/registration/options",
    (route) => problem(route, 400, "authentication_failed"),
    { times: 1 },
  );
  await submit.click();
  await expect(input).toHaveAccessibleDescription(
    "We couldn’t use this code. Paste the full code or ask the sender for a new one.",
  );
  await expect(page.getByLabel("Display name")).toHaveValue("Maya Chen");
  await page.route(
    "**/api/auth/registration/options",
    (route) => problem(route, 429, "authentication_rate_limited"),
    { times: 1 },
  );
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Too many attempts");
  await page.route("**/api/auth/registration/options", (route) => route.abort(), { times: 1 });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("could not be reached");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("canceled or timed out");
});

test("requires confirmation again when another tab switches accounts", async ({ page }) => {
  const state = await fixture(page);
  let attempts = 0;
  await page.route("**/api/workspaces/accept-invitation", (route) => {
    attempts++;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/enroll");
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  const input = page.getByLabel("Invitation code", { exact: true });
  await input.fill(code);
  state.account = secondAccount;
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByText("Signed in as Second account")).toBeVisible();
  await expect(input).toHaveValue("");
  expect(attempts).toBe(0);
});
