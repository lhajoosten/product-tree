import { expect, test } from "@playwright/test";
import { fixture } from "./identity";

test("opening a reset link hides the fragment and requires an explicit second factor", async ({
  page,
}) => {
  await fixture(page);
  await page.route("**/api/auth/password", (route) => route.fulfill({ json: true }));
  const email = "user@example.org";
  await page.route("**/api/auth/password/reset/request", (route) => {
    expect(route.request().postDataJSON()).toEqual({ email });
    return route.fulfill({ status: 204 });
  });
  const token = "A".repeat(43);
  let attempts = 0;
  await page.route("**/api/auth/password/reset/confirm", (route) => {
    attempts++;
    expect(route.request().postDataJSON()).toEqual({
      token,
      password: "a fresh sample password",
      code: "012345",
    });
    return route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Use email and password" }).click();
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If this email/)).toBeVisible();
  await page.goto("/");
  await page.goto("/reset-password#" + token);
  await expect(page.getByLabel(/^New password/)).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);
  expect(attempts).toBe(0);
  await page.getByLabel(/^New password/).fill("a fresh sample password");
  await page.getByLabel("Authenticator code").fill("012345");
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("heading", { name: "Password changed" })).toBeVisible();
  expect(attempts).toBe(1);
});
