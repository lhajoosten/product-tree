import { expect, test } from "@playwright/test";
import { fixture, problem, requestId } from "./identity";

test("password sign-in returns to Security and re-verifies without replaying an edit", async ({
  page,
}) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 320, height: 740 });
  const path = "**/api/auth/password";
  let purpose = "sign_in";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.route(path, (route) => route.fulfill({ json: true }));
  await page.route(path + "/start", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      email: "a@example.org",
      password: "only a test password",
      purpose,
    });
    return route.fulfill({ json: { challenge_id: requestId } });
  });
  await page.route(path + "/cancel", (route) => route.fulfill({ status: 204 }));
  await page.route(path + "/verify", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      code: "012345",
      challenge_id: requestId,
      purpose,
    });
    state.freshlyVerified = true;
    return route.fulfill({
      status: 204,
      headers: { "Set-Cookie": "pt_session=browser; HttpOnly; Path=/; SameSite=Lax" },
    });
  });
  let writes = 0;
  await page.route("**/api/accounts/me/passkeys/" + requestId, (route) => {
    writes++;
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    return route.fulfill({ status: 204 });
  });
  async function begin() {
    await button("Use email and password").click();
    await page.getByLabel("Email address").fill("a@example.org");
    await page.getByLabel("Password", { exact: true }).fill("only a test password");
    await button("Continue").click();
    await expect(
      page.getByRole("textbox", { name: "Authenticator code", exact: true }),
    ).toBeFocused();
  }
  async function finish() {
    await page.getByRole("textbox", { name: "Authenticator code", exact: true }).fill("012345");
    await button("Verify code").click();
  }
  await page.goto("/security");
  await begin();
  await button("Cancel").click();
  await expect(button("Sign in with a passkey")).toBeVisible();
  await begin();
  await finish();
  await expect(page.getByRole("heading", { name: "Security", exact: true })).toBeVisible();
  purpose = "reauthenticate";
  state.freshlyVerified = false;
  await button("Rename Passkey").click();
  await page.getByLabel("Passkey name").fill("Laptop");
  await button("Save name").click();
  await begin();
  await finish();
  await expect(page.getByText(/Identity verified/)).toBeVisible();
  await expect(page.getByLabel("Passkey name")).toHaveValue("Laptop");
  expect(writes).toBe(1);
  await button("Save name").click();
  await expect(page.getByLabel("Passkey name")).toHaveCount(0);
  expect(writes).toBe(2);
});
