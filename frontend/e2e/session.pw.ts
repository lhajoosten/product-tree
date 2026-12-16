import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixture, requestId, secondAccount, workspaceId } from "./identity";

async function openWorkspace(page: Page, destination = "Settings") {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.getByRole("link", { name: "Design workspace" }).click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
  await expect(page.getByText("Design workspace", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: destination }).click();
  await expect(page.getByRole("heading", { name: destination })).toBeVisible();
}

test("shows progress during a rename and expires the confirmation", async ({ page }) => {
  await fixture(page);
  await openWorkspace(page);
  const progress = page.getByRole("progressbar", { name: "Working" });
  const confirmation = page.getByText("Workspace renamed.");
  await page.route(
    `**/api/workspaces/${workspaceId}`,
    async (route) => {
      await expect(progress).toBeVisible();
      await expect(rename).toHaveAttribute("aria-busy", "true");
      await expect(rename).toBeDisabled();
      expect(await rename.boundingBox()).toEqual(bounds);
      await expect(confirmation).toHaveCount(0);
      await route.fallback();
    },
    { times: 1 },
  );
  await page.getByLabel("Workspace name").fill("Updated workspace");
  const rename = page.getByRole("button", { name: "Rename workspace" });
  const bounds = await rename.boundingBox();
  await rename.click();
  await expect(confirmation).toBeVisible();
  await expect(page.getByText("Updated workspace", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Workspace name")).toHaveValue("Updated workspace");
  await expect(progress).toHaveCount(0);
  await expect(confirmation).toHaveCount(0, { timeout: 7500 });
});

test("recovers an expired session without replaying the unfinished write", async ({ page }) => {
  const state = await fixture(page);
  await openWorkspace(page);
  await page.getByRole("textbox", { name: "Workspace name" }).fill("Unsaved workspace name");
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
  await expect(page.getByText(`Request ID ${requestId}`)).toBeVisible();
  await expect(page.getByText("Design workspace")).toHaveCount(0);

  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("textbox", { name: "Workspace name" })).toHaveValue(
    "Unsaved workspace name",
  );
  expect(state.renames).toEqual(["Unsaved workspace name"]);

  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(
    page.getByRole("button", { name: /Switch workspace, Unsaved workspace name/ }),
  ).toBeVisible();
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
  await openWorkspace(page, "Members");
  await page.getByRole("button", { name: "Invite member" }).click();
  state.freshlyVerified = false;
  await page.getByLabel("Invitation role").selectOption("editor");
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await page.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(page.getByText("Passkey verified. Submit your change again.")).toBeVisible();
  expect(state.invitationAttempts).toBe(1);
  await expect(page.getByLabel("Invitation role")).toHaveValue("editor");
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await expect(page.getByLabel("Invitation code", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Invite member" }).click();
  // Access can still change after the preflight. Exercise the server denial and its request ID.
  await page.route(
    "**/api/workspaces/*/invitations",
    (route) => {
      state.role = "viewer";
      return route.fallback();
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await expect(page.getByText("viewer", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(
    "Your access changed. You can still read products, but only Owners can invite people.",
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
    // The URL changes before the lazy route mounts. Exercise a complete round trip.
    await expect(page.getByRole("heading", { name: "Set up your account" })).toBeVisible();
    await page.goBack();
    await expect(heading).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
    await expect(page.getByText("Design workspace", { exact: true })).toBeVisible();
  });
}

test("waits for user action, blocks duplicate prompts and allows retry after cancellation", async ({
  page,
}) => {
  await fixture(page);
  let prompts = 0;
  await page.route("**/api/auth/sign-in/options", async (route) => {
    prompts++;
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("aria-busy", "true");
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
  await expect(page.getByRole("heading", { name: "Choose a workspace" })).toBeVisible();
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
  await openWorkspace(page, "Members");
  await page.getByRole("button", { name: "Invite member" }).click();
  await page.getByLabel("Invitation role").selectOption("editor");
  await page.getByLabel("Invitation role").selectOption("viewer");
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Issue invitation" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeFocused();
  await expect(page.getByText(/draft/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Members" })).toBeVisible();
  expect(state.invitationAttempts).toBe(0);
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
  await expect(page).toHaveURL(`/workspaces/${workspaceId}`);
  await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.getByRole("link", { name: state.name }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByLabel("Workspace name")).toHaveValue(state.name);
  expect(state.renames).toEqual(["Private draft"]);
});
