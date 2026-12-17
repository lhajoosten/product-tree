import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fixture, problem, requestId, workspaceId } from "./identity";

const home = `/workspaces/${workspaceId}`;
const other = `/workspaces/${requestId}`;
const cedar = { id: requestId, name: "Cedar Collective", role: "viewer" } as const;

async function setup(page: Page) {
  const state = await fixture(page);
  state.name = "Northstar Studio";
  state.joined.push(cedar);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  const rosters: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/members")) rosters.push(new URL(request.url()).pathname);
  });
  await page.route("**/api" + other, (route) => route.fulfill({ json: cedar }));
  await page.route("**/api" + other + "/products", (route) =>
    route.fulfill({ json: [{ id: requestId, name: "Field Notes" }] }),
  );
  return { state, rosters };
}

test("switches from Members and rechecks access on Back", async ({ page }) => {
  const { state, rosters } = await setup(page);
  await page.route("**/api" + home + "/members", (route) =>
    route.fulfill({ json: [{ id: requestId, name: "Private member", role: "owner" }] }),
  );
  await page.goto("/");
  await page.getByRole("link", { name: /Northstar Studio.*owner/i }).click();
  await page.getByRole("link", { name: "Members" }).click();
  await expect(page.getByText("Private member")).toBeVisible();
  const current = page
    .getByRole("navigation", { name: "Workspace" })
    .locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAccessibleName("Members");
  const trigger = page.getByRole("button", { name: /^Account,/ });
  await trigger.press("Enter");
  const link = page.getByRole("link", { name: /Cedar Collective/ });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "My profile" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Security" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await link.click();
  await expect(page).toHaveURL(other);
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await expect(trigger).toContainText(cedar.name);
  await expect(current).toHaveAccessibleName("Products");
  await expect(page.getByText("Field Notes")).toBeVisible();
  await expect(
    page.getByText(/Private member|Northstar Studio|Members|Settings|New product/),
  ).toHaveCount(0);
  state.member = false;
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeFocused();
  await expect(page.getByText(/Cedar Collective|Northstar Studio|Private member/)).toHaveCount(0);
  await page.getByRole("link", { name: "Back to workspaces" }).click();
  await expect(page.getByText("Northstar Studio")).toHaveCount(0);
  expect(rosters).toEqual(["/api" + home + "/members"]);
});

test("keeps an Editor's settings separate from another workspace at 320px", async ({ page }) => {
  const { state, rosters } = await setup(page);
  state.role = "editor";
  state.name = "W".repeat(120);
  await page.setViewportSize({ width: 320, height: 764 });
  await page.goto(home + "?tab=members");
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Members" })).toHaveCount(0);
  await expect(page.getByText("editor", { exact: true })).toBeInViewport();
  const trigger = page.getByRole("button", { name: /^Account,/ });
  await expect(trigger).toHaveAccessibleName(new RegExp(state.name));
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(
    page.getByRole("navigation", { name: "Workspace" }).locator('[aria-current="page"]'),
  ).toHaveAccessibleName("Settings");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByLabel("Workspace name").fill("Updated");
  await page.getByRole("button", { name: "Rename workspace" }).click();
  await expect(trigger).toContainText("Updated");
  await page.getByLabel("Workspace name").fill("Unsubmitted");
  await trigger.click();
  await page.getByRole("link", { name: /Cedar Collective/ }).click();
  await expect(page.getByText("Field Notes")).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Workspace name")).toHaveValue("Updated");
  expect(rosters).toEqual([]);
});

test("offers both paths with no memberships and signs out from a new workspace", async ({
  page,
}) => {
  const { state } = await setup(page);
  state.member = false;
  state.joined = [];
  await page.route("**/api/workspaces/", (route) => {
    state.member = true;
    return route.fulfill({
      status: 201,
      json: { id: workspaceId, name: state.name, role: "owner" },
    });
  });
  await page.route("**/api/auth/session", (route) =>
    route.request().method() === "DELETE"
      ? route.fulfill({ status: 204, headers: { "Set-Cookie": "pt_session=; Max-Age=0; Path=/" } })
      : route.fallback(),
  );
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Join with a code" })).toBeVisible();
  await page.getByText("New workspace", { exact: false }).click();
  await page.getByLabel("Workspace name").fill(state.name);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(home);
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "Home" })).toBeVisible();
  await page.getByRole("button", { name: /Account/ }).press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "My profile" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Security" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "All workspaces" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Appearance")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeVisible();
  await expect(page.getByText(state.name)).toHaveCount(0);
});

test("retries a failed workspace read without showing stale content", async ({ page }) => {
  await setup(page);
  await page.route("**/api" + home, (route) => route.abort(), { times: 1 });
  await page.goto(home);
  await expect(page.getByText("Northstar Studio")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Unable to load your workspace" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
});

test("rechecks a downgrade during an Owner roster read and honors old admin links", async ({
  page,
}) => {
  const { state, rosters } = await setup(page);
  await page.route("**/api" + home + "/members", (route) => {
    state.role = "editor";
    return problem(route, 403, "permission_denied");
  });
  await page.goto(home + "?admin=true");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Members" })).toHaveCount(0);
  await expect(page.getByText("editor", { exact: true })).toBeVisible();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  expect(rosters).toEqual(["/api" + home + "/members"]);
});

test("aligns workspace controls and keeps the current role with the account", async ({ page }) => {
  await setup(page);
  await page.route("**/api" + home + "/products", (route) =>
    route.fulfill({ json: [{ id: requestId, name: "Field Notes" }] }),
  );
  await page.goto(home);
  const account = page.getByRole("button", { name: /^Account,/ });

  await expect(account.getByText("owner", { exact: true })).toBeVisible();
  await expect(account).not.toContainText("⌄");

  await account.hover();
  const padding = await account.evaluate((button) => {
    const style = getComputedStyle(button);
    return [style.paddingInlineStart, style.paddingInlineEnd].map((x) => parseFloat(x));
  });
  expect(Math.min(...padding)).toBeGreaterThanOrEqual(8);
  const title = page.getByRole("heading", { name: "Products", exact: true });
  const create = page.getByRole("button", { name: "New product" });
  const tabs = page.getByRole("navigation", { name: "Workspace" });
  const row = page.getByRole("link", { name: "Field Notes" });
  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const headingRow = await create.evaluate((el) => el.getBoundingClientRect());
    const gapAbove =
      headingRow.top -
      (await page.locator("header").evaluate((el) => el.getBoundingClientRect().bottom));
    const summary = await page
      .getByText("Northstar Studio · 1 product", { exact: true })
      .evaluate((el) => el.getBoundingClientRect());
    expect(summary.top - headingRow.bottom).toBe(gapAbove);
    const listTop = await row.evaluate((el) => el.closest("ul")?.getBoundingClientRect().top ?? 0);
    expect(listTop - summary.bottom).toBe(16);
    const members = tabs.getByRole("link", { name: "Members" });
    await members.hover();
    await expect(members).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect(
      await members.evaluate((el) => parseFloat(getComputedStyle(el).paddingInlineStart)),
    ).toBeGreaterThanOrEqual(4);
    const bounds = await tabs.evaluate((el) => el.getBoundingClientRect());
    expect(Math.abs(bounds.left + bounds.width / 2 - width / 2)).toBeLessThan(1);
    const gutter = width < 640 ? 16 : 32;
    expect(
      await page
        .getByRole("link", { name: "Home", exact: true })
        .evaluate((el) => el.getBoundingClientRect().left),
    ).toBe(gutter);
    expect(await account.evaluate((el) => el.getBoundingClientRect().right)).toBe(width - gutter);
    const left = await title.evaluate((el) => el.getBoundingClientRect().left);
    expect(summary.left).toBe(left);
    expect(await row.evaluate((el) => el.getBoundingClientRect().left)).toBe(left);
    expect(headingRow.right).toBe(width - left);
    expect(bounds.bottom).toBeLessThanOrEqual(headingRow.top);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await account.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "My profile" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Security" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: /Cedar Collective/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "All workspaces" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Appearance")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await account.click();
  await page.getByRole("link", { name: /Cedar Collective/ }).click();
  await expect(account.getByText("viewer", { exact: true })).toBeVisible();
});

test("sign-in keeps the account action in view across the illustration breakpoint", async ({
  page,
}) => {
  await fixture(page);
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto("/");
  const signIn = page.getByRole("button", { name: "Sign in with a passkey" });
  const illustration = page.getByAltText("Product → Release → Epic → Feature → Story → Task");
  await expect(signIn).toBeInViewport();
  await expect(illustration).toBeHidden();
  await signIn.focus();
  await page.setViewportSize({ width: 920, height: 844 });
  await expect(illustration).toBeInViewport();
  await expect(signIn).toBeFocused();
  await expect(signIn).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(920);
});

for (const colorScheme of ["dark", "light"] as const) {
  test(
    "returns safely from an unavailable deep link with the keyboard in " + colorScheme,
    async ({ page }) => {
      const { state } = await setup(page);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.route("**/api" + home, (route) => route.abort(), { times: 1 });
      await page.goto(home + "?tab=members");
      const error = page.getByRole("heading", { name: "Unable to load your workspace" });
      await expect(error).toBeFocused();
      await expect(page.getByText(/Northstar Studio|Private member/)).toHaveCount(0);
      await expect(page.getByRole("banner")).toContainText("Product Tree");
      await expect(page.getByRole("link", { name: "Back to workspaces" })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      state.member = false;
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeFocused();
      await expect(page.getByText(/Northstar Studio|Private member/)).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Back to workspaces" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL("/");
      await expect(page.getByRole("heading", { name: "Choose a workspace" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Join with a code" })).toBeVisible();
    },
  );
}
