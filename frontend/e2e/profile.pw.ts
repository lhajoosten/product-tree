import { zEmailRequest } from "../src/api/generated/zod.gen.ts";
import { expect, test, type Page } from "@playwright/test";
import { fixture, problem, secondAccount, workspaceId } from "./identity";

async function signedIn(page: Page) {
  const state = await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  return state;
}

async function openProfile(page: Page) {
  await page.getByRole("button", { name: /^Account,/ }).press("Enter");
  await page.keyboard.press("Tab");
  const link = page.getByRole("link", { name: "My profile" });
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "My profile" })).toBeFocused();
  return page.getByRole("textbox", { name: "Display name" });
}

test("edit without memberships, validate, retry and refresh the menu", async ({ page }) => {
  const state = await signedIn(page);
  state.member = false;
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  let writes = 0;
  await page.route("**/api/accounts/me", (route) => {
    expect(route.request().method()).toBe("PATCH");
    expect(route.request().postDataJSON()).toEqual({
      expected_account_id: state.account,
      name: "Ada Lovelace",
    });
    if (++writes === 1) return problem(route, 500, "unexpected");
    state.displayName = "Ada Lovelace";
    return route.fulfill({ status: 204 });
  });
  await page.goto("/");
  const field = await openProfile(page);
  await expect(field).toHaveValue("Workspace owner");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const save = page.getByRole("button", { name: "Save changes" });
  await field.fill("   ");
  await save.click();
  await expect(page.getByText("Enter a display name.")).toBeVisible();
  await field.fill("x".repeat(121));
  await save.click();
  await expect(page.getByText("Use at most 120 characters.")).toBeVisible();
  expect(writes).toBe(0);
  await field.fill(" Ada Lovelace ");
  await save.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(field).toHaveValue(" Ada Lovelace ");
  await save.click();
  await expect(page.getByRole("button", { name: "Account, Ada Lovelace" })).toBeVisible();
  await expect(page.getByText("You do not belong to any workspaces yet.")).toBeVisible();
  expect(writes).toBe(2);
});

test("cancel returns to the workspace view without writing", async ({ page }) => {
  await signedIn(page);
  const url = "/workspaces/" + workspaceId + "?tab=settings";
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const before = page.url();
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/accounts/me")) writes.push(request.method());
  });
  const field = await openProfile(page);
  await field.fill("Discard me");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(before);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(writes).toEqual([]);
  await expect(page.getByRole("button", { name: /Account, Workspace owner/ })).toBeVisible();
});

test("discard a private edit after a session change or sign-out", async ({ page }) => {
  const state = await signedIn(page);
  await page.goto("/profile");
  const field = page.getByRole("textbox", { name: "Display name" });
  await field.fill("Private draft");
  state.account = secondAccount;
  await page.route("**/api/accounts/me", (route) => problem(route, 409, "identity_conflict"));
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(field).toHaveValue("Second account");
  await expect(
    page.getByText("The signed-in account changed. Your edits were discarded."),
  ).toBeVisible();
  await page.context().clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeVisible();
  await expect(field).toHaveCount(0);
});

test("return to a direct profile link after sign-in and cancel to the directory", async ({
  page,
}) => {
  await fixture(page);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "My profile" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Choose a workspace" })).toBeVisible();
});

test("add, resend and change a private email without replacing it early", async ({ page }) => {
  const state = await signedIn(page);
  let verified: string | null = null;
  let pending: string | null = null;
  let attempts = 0;
  await page.route("**/api/accounts/me/email", (route) =>
    route.fulfill({ json: { account_id: state.account, verified, pending } }),
  );
  await page.route("**/api/accounts/me/email/request", (route) => {
    const body = zEmailRequest.parse(route.request().postDataJSON());
    expect(body.expected_account_id).toBe(state.account);
    if (++attempts === 1) return problem(route, 503, "email_delivery_failed");
    pending = body.email;
    return route.fulfill({ status: 204 });
  });
  const code = "00123456";
  let submissions = 0;
  await page.route("**/api/accounts/me/email/confirm", (route) => {
    expect(route.request().postDataJSON()).toEqual({ expected_account_id: state.account, code });
    if (++submissions === 1) return problem(route, 429, "authentication_rate_limited");
    verified = pending;
    pending = null;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/profile");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Add email").click();
  await page.getByLabel("Email address").fill("me@example.org");
  await button("Send code").click();
  await expect(page.getByText(/Couldn’t send/)).toBeVisible();
  await button("Send code").click();
  const proof = page.getByLabel("Verification code", { exact: true });
  await expect(proof).toHaveAttribute("inputmode", "numeric");
  await expect(proof).toHaveAttribute("autocomplete", "one-time-code");
  await proof.fill("1234567");
  await button("Verify email").click();
  await expect(page.getByText(/Enter the 8-digit code/)).toBeVisible();
  expect(submissions).toBe(0);
  await proof.fill("0012 3456");
  await button("Verify email").click();
  await expect(page.getByText(/Too many incorrect attempts/)).toBeVisible();
  await button("Resend code").click();
  await expect(proof).toHaveValue("");
  await proof.fill(code);
  await button("Verify email").click();
  const current = page.getByText("Verified · me@example.org");
  await expect(current).toBeVisible();
  await button("Change email").click();
  await page.getByLabel("Email address").fill("next@example.org");
  await button("Send code").click();
  await expect(page.getByText(/Check next@example.org/)).toBeVisible();
  await expect(current).toBeVisible();
  expect(attempts).toBe(4);
  expect(page.url()).not.toContain(code);
});
