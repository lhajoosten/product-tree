import { expect, test } from "@playwright/test";
import { fixture, problem, registration } from "./identity";

const token = "rE_-" + "x".repeat(39);
const options = "**/api/auth/registration/options";
const verify = "**/api/auth/recovery/verify";
const replace = "Create replacement passkey";

test("explains how to get a token and warns before replacement", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 320, height: 764 });
  await page.goto("/");
  await page.getByRole("link", { name: "Can’t use your passkey?" }).click();
  await page.getByRole("button", { name: "Use an operator token" }).click();
  await expect(page.getByRole("heading", { name: "Replace your passkey" })).toBeFocused();
  await expect(
    page.getByText(/Contact the person who runs Product Tree.*outside the app.*single-use/),
  ).toBeVisible();
  const input = page.getByLabel("Recovery token", { exact: true });
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("type", "password");
  await expect(input).toHaveAccessibleDescription(/15 minutes after/);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((value) => navigator.clipboard.writeText(value), token);
  await page.keyboard.press("Control+v");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show token" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(input).toHaveAttribute("type", "text");
  await expect(input).toHaveValue(token);
  await page.keyboard.press("Enter");
  await expect(input).toHaveAttribute("type", "password");
  await page.keyboard.press("Tab");
  const button = page.getByRole("button", { name: replace });
  await expect(button).toBeFocused();
  await expect(button).toHaveAccessibleDescription(
    /disables .*passkeys.*signs you out on all devices/,
  );
  await expect(page.getByRole("form")).toHaveText(
    /disables .*passkeys.*Create replacement passkey/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeFocused();
});

test("keeps rejected tokens private and distinguishes service failures", async ({ page }) => {
  await fixture(page);
  await page.goto("/recover");
  await page.getByRole("button", { name: "Use an operator token" }).click();
  const input = page.getByLabel("Recovery token", { exact: true });
  const submit = page.getByRole("button", { name: replace });
  await submit.click();
  await expect(input).toHaveAccessibleDescription(/43-character token/);
  await input.fill(token);
  await page.route(options, (r) => problem(r, 400, "authentication_failed"), { times: 1 });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText(/full token.*new one/);
  await expect(page.locator("body")).not.toContainText(token);
  expect(page.url()).not.toContain(token);
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state])),
  ).not.toContain(token);
  await page.route(options, (r) => problem(r, 429, "authentication_rate_limited"), { times: 1 });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Too many attempts");
  await page.route(options, (r) => r.abort(), { times: 1 });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("could not be reached");
});

test("retries cancellation before and after confirmed replacement without redeeming twice", async ({
  page,
}) => {
  const { prompts } = await registration(page, { token, purpose: "recovery" });
  let starts = 0;
  let completions = 0;
  await page.route(options, (r) => {
    starts++;
    return r.fallback();
  });
  await page.route(verify, async (r) => {
    completions++;
    await expect(page.getByRole("heading", { name: "Passkey replaced" })).toHaveCount(0);
    await r.fallback();
  });
  await page.addInitScript(() => {
    const credentials = navigator.credentials;
    const create = credentials.create.bind(credentials);
    const get = credentials.get.bind(credentials);
    credentials.create = async () => {
      credentials.create = create;
      throw new DOMException("Canceled", "NotAllowedError");
    };
    credentials.get = async () => {
      credentials.get = get;
      throw new DOMException("Canceled", "NotAllowedError");
    };
  });
  await page.goto("/recover");
  await page.getByRole("button", { name: "Use an operator token" }).click();
  await page.getByLabel("Recovery token", { exact: true }).fill(token);
  const submit = page.getByRole("button", { name: replace });
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("canceled or timed out");
  expect(completions).toBe(0);
  await submit.click();
  await expect(page.getByText("REPLACEMENT-CODE")).toBeVisible();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Finish" }).click();
  const heading = page.getByRole("heading", { name: "Passkey replaced" });
  await expect(heading).toBeFocused();
  await expect(
    page.getByText(/previous passkeys no longer work.*sessions have ended/),
  ).toBeVisible();
  expect(prompts()).toBe(0);
  const signIn = page.getByRole("button", { name: "Sign in with a passkey" });
  await signIn.click();
  await expect(page.getByRole("alert")).toContainText("canceled or timed out");
  await expect(heading).toBeVisible();
  await signIn.click();
  await expect(page.getByRole("link", { name: "Design workspace" })).toBeVisible();
  expect(prompts()).toBe(2);
  expect(starts).toBe(2);
  expect(completions).toBe(1);
});

test("keeps the form available when the token expires during the device prompt", async ({
  page,
}) => {
  const { prompts } = await registration(page, { token, purpose: "recovery" });
  await page.route(verify, (route) => problem(route, 400, "authentication_failed"));
  await page.goto("/recover");
  await page.getByRole("button", { name: "Use an operator token" }).click();
  await page.getByLabel("Recovery token", { exact: true }).fill(token);
  await page.getByRole("button", { name: replace }).click();
  await expect(page.getByRole("alert")).toContainText(/full token.*new one/);
  await expect(page.getByRole("heading", { name: "Passkey replaced" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: replace })).toBeEnabled();
  expect(prompts()).toBe(0);
});

test("offers other sign-in methods, then requires a mailbox link and an unused code", async ({
  page,
}) => {
  await registration(page, { token, purpose: "recovery" });
  await page.goto("/recover");
  await expect(page.getByRole("link", { name: /another method/ })).toHaveAttribute("href", "/");
  await expect(page.getByText(/Lost access to your email/)).toBeVisible();
  await page.route("**/api/auth/recovery/request", (r) => {
    expect(r.request().postDataJSON()).toEqual({ email: "user@example.org" });
    return r.fulfill({ status: 204 });
  });
  await page.getByLabel("Email address").fill("user@example.org");
  await page.getByRole("button", { name: "Send recovery link" }).click();
  await expect(page.getByText(/check your inbox/)).toBeVisible();
  const proof = "a".repeat(43);
  await page.goto("/");
  await page.goto("/recover#" + proof);
  await expect(page.getByLabel("Recovery code", { exact: true })).toBeVisible();
  expect(page.url()).not.toContain(proof);
  await page.route("**/api/auth/recovery/redeem", (r) => {
    expect(r.request().postDataJSON()).toEqual({ token: proof, code: "ONE-CODE" });
    return r.fulfill({ json: { token } });
  });
  await page.getByLabel("Recovery code", { exact: true }).fill("ONE-CODE");
  await page.getByRole("button", { name: "Use recovery code" }).click();
  await expect(page.getByLabel("Recovery token")).toHaveCount(0);
  await expect(page.getByRole("button", { name: replace })).toHaveAccessibleDescription(
    /removes your password.*replaces your recovery codes/,
  );
  await page.getByRole("button", { name: replace }).click();
  await expect(page.getByText("REPLACEMENT-CODE")).toBeVisible();
});
