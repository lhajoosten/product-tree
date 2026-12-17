import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixture, problem, requestId, secondAccount, workspaceId } from "./identity";

const home = `/workspaces/${workspaceId}?tab=members`;
const endpoint = `**/api/workspaces/${workspaceId}/invitations`;
const viewer = "v".repeat(43);
const editor = "e".repeat(43);
async function setup(page: Page) {
  const state = await fixture(page);
  state.name = "Northstar Studio";
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  const start = page.getByRole("button", { name: "Invite member" });
  const dialog = page.getByRole("dialog");
  const submit = dialog.getByRole("button", { name: "Issue invitation" });
  const role = dialog.getByLabel("Invitation role");
  const code = dialog.getByLabel("Invitation code", { exact: true });
  const copy = dialog.getByRole("button", { name: "Copy code" });
  await page.goto("/workspaces/" + workspaceId);
  await page.getByRole("link", { name: "Members" }).click();
  await expect(page).toHaveURL(home);
  await start.click();
  return { state, start, dialog, submit, role, code, copy };
}

test("binds two masked invitations to their issued roles and copies only the current code", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 764 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { start, dialog, role, submit, copy, code } = await setup(page);
  const requests: unknown[] = [];
  await page.route(endpoint, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { token: requests.length === 1 ? viewer : editor } });
  });
  await expect(role).toHaveValue("viewer");
  await expect(dialog).toContainText(/read products/i);
  await role.selectOption("owner");
  await expect(dialog).toContainText(/manage members/i);
  await role.selectOption("viewer");
  await submit.click();
  await expect(dialog.getByRole("heading", { name: "Invitation ready" })).toBeFocused();
  await expect(role).toHaveCount(0);
  await expect(dialog).toContainText(/Northstar Studio.*Viewer/);
  await expect(code).toHaveAttribute("type", "password");
  await dialog.getByRole("button", { name: "Show code" }).click();
  await expect(code).toHaveAttribute("type", "text");
  await expect(code).toHaveValue(viewer);
  await dialog.getByRole("button", { name: "Hide code" }).click();
  await expect(code).toHaveAttribute("type", "password");
  await copy.click();
  await expect(dialog.getByRole("status")).toContainText("Code copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(viewer);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(start).toBeFocused();
  await expect(code).toHaveCount(0);
  await start.press("Enter");
  await role.selectOption("editor");
  await expect(dialog).toContainText(/edit products/i);
  await submit.click();
  await expect(dialog).toContainText(/Northstar Studio.*Editor/);
  await copy.click();
  await expect(dialog.getByRole("status")).toContainText("Code copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(editor);
  expect(requests).toEqual([{ role: "viewer" }, { role: "editor" }]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.keyboard.press("Escape");
  await expect(start).toBeFocused();
  await expect(page.getByLabel("Invitation code", { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      JSON.stringify([location.href, history.state, localStorage, sessionStorage]),
    ),
  ).not.toContain(editor);
});

test("offers manual selection after clipboard denial without another issuance", async ({
  page,
}) => {
  const { state, dialog, submit, copy, code } = await setup(page);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new DOMException("Denied", "NotAllowedError");
        },
      },
    }),
  );
  await submit.click();
  await copy.click();
  await expect(dialog.getByRole("alert")).toContainText(/manually/i);
  await expect(dialog.getByText("Code copied")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Select code" }).click();
  await expect(code).toBeFocused();
  expect(
    await code.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]),
  ).toEqual([0, 43]);
  expect(state.invitationAttempts).toBe(1);
});

test("cancels stale verification and keeps the selected role for explicit review after verification", async ({
  page,
}) => {
  const { state, start, submit, role, dialog } = await setup(page);
  state.freshlyVerified = false;
  let prompts = 0;
  await page.route("**/api/auth/reauthentication/options", (route) => {
    prompts++;
    return route.fallback();
  });
  await role.selectOption("editor");
  await submit.click();
  await expect(dialog).toContainText(/Verify your passkey.*Editor invitation.*Northstar Studio/);
  await expect(dialog).toContainText(requestId);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(start).toBeFocused();
  expect(prompts).toBe(0);
  await start.click();
  await expect(role).toHaveValue("viewer");
  await submit.click();
  await dialog.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(dialog).toContainText("Passkey verified");
  await expect(role).toHaveValue("viewer");
  expect(prompts).toBe(1);
  expect(state.invitationAttempts).toBe(2);
  await submit.click();
  await expect(dialog).toContainText("Invitation ready");
  expect(state.invitationAttempts).toBe(3);
});

test("disables duplicate writes and keeps non-verification failures actionable", async ({
  page,
}) => {
  const { dialog, submit, role } = await setup(page);
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route(endpoint, async (route) => {
    attempts++;
    await pending;
    return problem(route, 403, "request_origin_rejected");
  });
  await submit.click();
  await expect(submit).toBeDisabled();
  await expect(role).toBeDisabled();
  await page.keyboard.press("Enter");
  release();
  await expect(dialog).toContainText(requestId);
  await expect(dialog.getByRole("alert")).toContainText("configured address");
  await expect(dialog.getByRole("button", { name: /passkey/i })).toHaveCount(0);
  expect(attempts).toBe(1);
});

test("clears the result on downgrade before copying", async ({ page }) => {
  const { state, submit, copy, code } = await setup(page);
  await submit.click();
  await expect(code).toBeVisible();
  state.role = "editor";
  await copy.click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await expect(page.getByRole("alert")).toContainText(/edit products.*only Owners/i);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Members" })).toHaveCount(0);
});

test("clears issued data after sign-out in another tab", async ({ page }) => {
  const { submit, code } = await setup(page);
  await submit.click();
  await expect(code).toBeVisible();
  await page.context().clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeFocused();
  await expect(page.getByLabel("Invitation code", { exact: true })).toHaveCount(0);
});

test("announces copy only when the clipboard resolves", async ({ page }) => {
  const { submit, dialog, copy } = await setup(page);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            document.addEventListener("finish-copy", () => resolve(), { once: true });
            document.body.dataset.copy = "pending";
          }),
      },
    }),
  );
  await submit.click();
  await copy.click();
  await expect(page.locator("body")).toHaveAttribute("data-copy", "pending");
  await expect(dialog.getByText("Code copied.")).toHaveCount(0);
  await page.evaluate(() => document.dispatchEvent(new Event("finish-copy")));
  await expect(dialog.getByRole("status")).toHaveText("Code copied.");
});

test("clears the invitation on navigation and never restores it from history", async ({ page }) => {
  const { submit, code, start } = await setup(page);
  await submit.click();
  await expect(code).toBeVisible();
  await page.goBack();
  await page.goForward();
  await expect(start).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await start.click();
  await expect(submit).toBeVisible();
  await expect(code).toHaveCount(0);
});

test("drops the pending invitation when verification reveals a downgrade", async ({ page }) => {
  const { state, dialog, submit } = await setup(page);
  state.freshlyVerified = false;
  await submit.click();
  await expect(dialog.getByRole("heading", { name: "Confirm your identity" })).toBeVisible();
  state.role = "viewer";
  await dialog.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(page.getByRole("alert")).toContainText("only Owners can invite people");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Members" })).toHaveCount(0);
  expect(state.invitationAttempts).toBe(1);
});

test("restores only the role after session expiry and never replays issuance", async ({ page }) => {
  const { role, state, submit, dialog } = await setup(page);
  await role.selectOption("editor");
  await page.context().clearCookies();
  await submit.click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeFocused();
  await expect(page.getByText("Northstar Studio")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(role).toHaveValue("editor");
  await expect(dialog).toContainText("Northstar Studio");
  expect(state.invitationAttempts).toBe(0);
  await submit.click();
  await expect(dialog).toContainText("Invitation ready");
  expect(state.invitationAttempts).toBe(1);
});

test("rechecks the acting account before issuing an invitation", async ({ page }) => {
  const { state, submit, dialog } = await setup(page);
  state.account = secondAccount;
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Account, Second account/ })).toBeVisible();
  expect(state.invitationAttempts).toBe(0);
});

test("a known downgrade prevents the invitation write", async ({ page }) => {
  const { state, submit, dialog } = await setup(page);
  state.role = "viewer";
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("only Owners can invite people");
  expect(state.invitationAttempts).toBe(0);
});

test("owners send, retry failed delivery and revoke an addressed invitation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.emulateMedia({ colorScheme: "dark" });
  await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  const path = "**/api/workspaces/" + workspaceId + "/email-invitations";
  const email = "invitee@example.org";
  const pending = {
    id: requestId,
    email,
    role: "viewer",
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  };
  let delivery = "";
  await page.route(path, (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: { enabled: true, pending: delivery ? [{ ...pending, delivery }] : [] },
      });
    expect(route.request().postDataJSON()).toEqual({ email, role: "viewer" });
    delivery = "failed";
    return route.fulfill({ status: 202 });
  });
  await page.route(path + "/" + requestId + "/resend", (route) => {
    delivery = "sent";
    return route.fulfill({ status: 202 });
  });
  await page.route(path + "/" + requestId, (route) => {
    expect(route.request().method()).toBe("DELETE");
    delivery = "";
    return route.fulfill({ status: 204 });
  });
  await page.goto(home);
  await page.getByRole("button", { name: "Invite member" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText(/Delivery failed/)).toBeVisible();
  await page.getByRole("button", { name: "Resend" }).click();
  await page.getByRole("button", { name: "Send new link" }).click();
  await expect(page.getByText(/Viewer · Sent/)).toBeVisible();
  await page.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("button", { name: "Confirm revoke" }).click();
  await expect(page.getByText("No pending invitations.")).toBeVisible();
});
