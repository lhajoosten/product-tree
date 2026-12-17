import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { PasskeySummary } from "../src/api/generated/types.gen";
import { fixture, problem, requestId, secondAccount, workspaceId } from "./identity";

test("manage a backup passkey without workspace membership", async ({ page }) => {
  const state = await fixture(page);
  state.member = false;
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  const owner = { expected_account_id: state.account };
  const path = "**/api/accounts/me/passkeys";
  const original: PasskeySummary = {
    id: workspaceId,
    label: "Laptop",
    created_at: null,
    last_used_at: "2026-01-21T12:00:00Z",
  };
  let keys = [original];
  await page.route(path, (route) =>
    route.fulfill({ json: { account_id: state.account, passkeys: keys } }),
  );
  await page.route(path + "/options", (route) => {
    expect(route.request().postDataJSON()).toEqual(owner);
    return route.fulfill({
      json: {
        ceremony_id: requestId,
        public_key_json: JSON.stringify({
          challenge: randomBytes(32).toString("base64url"),
          rp: { id: "localhost", name: "Product Tree" },
          user: { id: randomBytes(16).toString("base64url"), name: "Owner", displayName: "Owner" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          excludeCredentials: [{ type: "public-key", id: randomBytes(32).toString("base64url") }],
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
        }),
      },
    });
  });
  await page.route(path + "/verify", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      ...owner,
      label: "Phone",
      ceremony_id: requestId,
      credential_json: expect.any(String),
    });
    keys.push({
      id: requestId,
      label: "Phone",
      created_at: "2026-02-20T12:00:00Z",
      last_used_at: null,
    });
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/" + requestId, (route) => {
    expect(route.request().method()).toBe("PATCH");
    expect(route.request().postDataJSON()).toEqual({ ...owner, label: "New phone" });
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    keys = keys.map((item) => (item.id === requestId ? { ...item, label: "New phone" } : item));
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/" + requestId + "/revoke", (route) => {
    expect(route.request().postDataJSON()).toEqual(owner);
    keys = [original];
    return route.fulfill({ status: 204 });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await page.getByRole("button", { name: /^Account,/ }).click();
  await page.getByRole("link", { name: "Security" }).click();
  await expect(page.getByRole("heading", { name: "Security" })).toBeFocused();
  await expect(page.getByText(/Last used/)).toBeVisible();
  await expect(button("Revoke Laptop")).toHaveCount(0);
  await button("Add passkey").click();
  const field = page.getByRole("textbox", { name: "Passkey name" });
  await expect(field).toBeFocused();
  await field.fill("Phone");
  await button("Create passkey").click();
  await expect(button("Rename Phone")).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  state.freshlyVerified = false;
  await button("Rename Phone").click();
  await field.fill("New phone");
  await button("Save name").click();
  await button("Verify with a passkey").click();
  await expect(page.getByText(/Passkey verified/)).toBeVisible();
  await expect(field).toHaveValue("New phone");
  await button("Save name").click();
  await button("Revoke New phone").click();
  await button("Cancel").click();
  await expect(button("Revoke New phone")).toBeFocused();
  await button("Revoke New phone").click();
  await button("Revoke passkey").click();
  await expect(page.getByText(/your only sign-in method/)).toBeVisible();
  expect(keys).toEqual([original]);
  await button("Done").click();
  await expect(page).toHaveURL("http://localhost:4179/");
});

test("cancel the platform prompt and discard the draft on account switch", async ({ page }) => {
  const state = await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.credentials, "create", {
      value: () => Promise.reject(new DOMException("Canceled", "NotAllowedError")),
    });
  });
  await page.route("**/api/accounts/me/passkeys/options", (route) =>
    route.fulfill({
      json: {
        ceremony_id: requestId,
        public_key_json: JSON.stringify({
          challenge: "YWJjZA",
          rp: { id: "localhost", name: "Product Tree" },
          user: { id: "YWJjZA", name: "Owner", displayName: "Owner" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
        }),
      },
    }),
  );
  let attempts = 0;
  await page.route("**/api/accounts/me/passkeys/verify", (route) => {
    attempts++;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/security");
  await page.getByRole("button", { name: "Add passkey" }).click();
  await page.getByRole("textbox", { name: "Passkey name" }).fill("Private device");
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(page.getByText(/canceled or timed out/)).toBeVisible();
  expect(attempts).toBe(0);
  state.account = secondAccount;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("textbox", { name: "Passkey name" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add passkey" })).toBeEnabled();
});

test("confirm individual and bulk sign-out while keeping this browser", async ({ page }) => {
  const state = await fixture(page);
  state.freshlyVerified = false;
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  const path = "**/api/accounts/me/sessions";
  const current = {
    id: requestId,
    device: "Chrome on Linux",
    current: true,
    created_at: "2026-01-21T11:00:00Z",
    last_seen_at: "2026-01-21T12:00:00Z",
  };
  const phone = { ...current, id: workspaceId, device: "Safari on iPhone", current: false };
  const laptop = { ...phone, id: secondAccount, device: "Firefox on Windows" };
  let sessions = [current, phone, laptop];
  const body = { expected_account_id: state.account, expected_session_id: requestId };
  await page.route(path, (route) =>
    route.fulfill({ json: { account_id: state.account, sessions } }),
  );
  await page.route(path + "/" + phone.id + "/revoke", (route) => {
    expect(route.request().postDataJSON()).toEqual(body);
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    sessions = [current, laptop];
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/revoke-others", (route) => {
    expect(route.request().postDataJSON()).toEqual(body);
    sessions = [current];
    return route.fulfill({ status: 204 });
  });
  await page.goto("/security");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.getByText("This session")).toBeVisible();
  await expect(button("Sign out Chrome on Linux")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const remote = button("Sign out Safari on iPhone");
  await remote.click();
  await button("Cancel").click();
  await expect(remote).toBeFocused();
  await remote.click();
  await button("Confirm sign out").click();
  await button("Verify with a passkey").click();
  await expect(page.getByText(/Passkey verified/)).toBeVisible();
  await expect(remote).toBeDisabled();
  await button("Confirm sign out").click();
  await expect(remote).toHaveCount(0);
  await expect(button("Sign out Firefox on Windows")).toBeEnabled();
  await button("Sign out other devices").click();
  await button("Confirm sign out").click();
  await expect(page.getByText("You’re only signed in here.")).toBeVisible();
  await expect(button("Sign out other devices")).toHaveCount(0);
  await expect(page.getByText("This session")).toBeVisible();
  // Another browser can sign out while confirmation is open.
  sessions = [current, laptop];
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button("Sign out Firefox on Windows").click();
  sessions = [current];
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(button("Confirm sign out")).toHaveCount(0);
  await expect(page.getByText("You’re only signed in here.")).toBeVisible();
});

test("set up, cancel, and remove a password and authenticator as one method", async ({ page }) => {
  const state = await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.setViewportSize({ width: 320, height: 740 });
  const path = "**/api/accounts/me/password";
  const status: import("../src/api/generated/types.gen").PasswordStatus = {
    account_id: state.account,
    available: true,
    email: "owner@example.org",
    version: null,
  };
  const secret = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  await page.route(path, (route) => route.fulfill({ json: status }));
  await page.route(path + "/setup", (route) =>
    route.fulfill({ json: { setup_id: workspaceId, secret } }),
  );
  await page.route(path + "/cancel", (route) => route.fulfill({ status: 204 }));
  await page.route(path + "/confirm", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      expected_account_id: state.account,
      setup_id: workspaceId,
      password: "a long sample passphrase",
      code: "012345",
    });
    status.version = workspaceId;
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/remove", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      version: workspaceId,
      expected_account_id: state.account,
    });
    status.version = null;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/security");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const setup = button("Set up password and authenticator");
  await setup.click();
  await expect(page.getByLabel(/^New password/)).toHaveAttribute("autocomplete", "new-password");
  await page.getByText("Enter a setup key manually").click();
  await expect(page.getByText(secret)).toBeVisible();
  await expect(page.locator("svg").filter({ hasText: "Authenticator setup QR code" })).toHaveCount(
    1,
  );
  await button("Cancel").click();
  await expect(page.getByText(secret)).toHaveCount(0);
  await setup.click();
  await page.getByLabel(/^New password/).fill("a long sample passphrase");
  await page.getByLabel("Authenticator code").fill("012345");
  await button("Save sign-in method").click();
  await expect(button("Revoke Passkey")).toBeEnabled();
  await button("Remove").click();
  await button("Confirm removal").click();
  await expect(setup).toBeVisible();
  await expect(button("Revoke Passkey")).toHaveCount(0);
});

test("manage a configured password when setup is unavailable", async ({ page, baseURL }) => {
  const state = await fixture(page);
  state.freshlyVerified = false;
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  const path = "**/api/accounts/me/password";
  let version: string | null = workspaceId;
  await page.route(path, (route) =>
    route.fulfill({
      json: {
        account_id: state.account,
        email: "owner@example.org",
        available: false,
        version,
      },
    }),
  );
  await page.route(path + "/remove", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      expected_account_id: state.account,
      version: workspaceId,
    });
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    version = null;
    return route.fulfill({ status: 204 });
  });
  await page.route(
    "**/api/accounts/me/passkeys",
    (route) =>
      route.fulfill({
        json: { account_id: state.account, passkeys: [] },
      }),
    { times: 1 },
  );
  await page.goto("/security");
  const section = page.getByRole("region", { name: "Password and authenticator" });
  const remove = section.getByRole("button", { name: "Remove", exact: true });
  await expect(section).toBeVisible();
  await expect(section.getByText(/replacement is temporarily unavailable/i)).toBeVisible();
  await expect(
    section.getByRole("button", { name: "Replace password and authenticator" }),
  ).toBeDisabled();
  await expect(section.getByText(/Add a passkey before removing/)).toBeVisible();
  await expect(remove).toHaveCount(0);

  await page.reload();
  await expect(page.getByText(/your only sign-in method/)).toHaveCount(0);
  await remove.click();
  const confirm = section.getByRole("button", { name: "Confirm removal" });
  await confirm.click();
  await section.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(section.getByText(/Passkey verified/)).toBeVisible();
  expect(version).toBe(workspaceId);
  await confirm.click();
  await expect(section).toHaveCount(0);
  expect(version).toBeNull();
  await expect(page.getByRole("button", { name: "Revoke Passkey" })).toHaveCount(0);
});
