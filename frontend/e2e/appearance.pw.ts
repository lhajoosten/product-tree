import { expect, test, type Page } from "@playwright/test";
import { fixture } from "./identity";

async function openAppearance(page: Page) {
  await page.getByRole("button", { name: /Account,/ }).click();
  return page.getByRole("combobox", { name: "Appearance" });
}

async function signIn(page: Page) {
  await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.goto("/");
}

for (const path of ["/enroll", "/recover"]) {
  test(path + " shows only branding and retains the link back to sign-in", async ({ page }) => {
    await fixture(page);
    await page.goto(path);
    const header = page.getByRole("banner");
    await expect(header.getByText("Product Tree")).toBeVisible();
    await expect(header.getByRole("link", { name: "Home" })).toHaveCount(0);
    await expect(header.getByRole("combobox", { name: "Appearance" })).toHaveCount(0);
    const back = page.getByRole("link", { name: /Back to sign in/ });
    expect(await back.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(
      24,
    );
    await back.click();
    await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeVisible();
  });
}

test("resolves System and restores the keyboard choice before startup", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await signIn(page);
  const theme = await openAppearance(page);
  const root = page.locator("html");
  await expect(theme).toHaveValue("system");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("color-scheme", "light");
  await theme.press("End");
  await expect(theme).toHaveValue("dark");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await expect(page.locator("header")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.route("**/*.js", (route) => route.abort());
  await page.reload();
  await expect(root).toHaveCSS("color-scheme", "dark");
  await expect(page.locator("#root")).toBeEmpty();
});

test("handles invalid settings and denied storage without losing the live choice", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await signIn(page);
  await page.evaluate(() => localStorage.setItem("product-tree.appearance", "invalid"));
  await page.reload();
  const theme = await openAppearance(page);
  await expect(theme).toHaveValue("system");
  await page.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    }),
  );
  await page.reload();
  await openAppearance(page);
  await expect(theme).toHaveValue("system");
  await theme.selectOption("light");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await page.emulateMedia({ colorScheme: "light" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(theme).toHaveValue("light");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await theme.selectOption("system");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});

test("sign-in follows saved appearance and traces the tree on demand", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await signIn(page);
  const theme = await openAppearance(page);
  await theme.selectOption("dark");
  await page.context().clearCookies();
  await page.goto("/");
  const tree = page.getByRole("button", { name: /Trace Product/ });
  await expect(tree).toBeVisible();
  await expect(tree).toHaveCSS("color-scheme", "dark");
  const darkBackground = await tree.evaluate(
    (element) => getComputedStyle(element).backgroundImage,
  );
  await page.evaluate(() => localStorage.removeItem("product-tree.appearance"));
  await page.reload();
  await expect(tree).toHaveCSS("color-scheme", "light");
  await expect(tree).not.toHaveCSS("background-image", darkBackground);
  const layer = tree.locator('img[alt=""]');
  await tree.hover({ position: { x: 50, y: 80 } });
  const start = await layer.evaluate((element) => getComputedStyle(element).maskPosition);
  await tree.hover();
  await expect(layer).not.toHaveCSS("mask-position", start);
  await expect(layer).toHaveCSS("opacity", "1");
  await expect(layer).not.toHaveCSS("mask-image", "none");
  await page.mouse.move(0, 0);
  await expect(layer).toHaveCSS("opacity", "0");
  await tree.press("Enter");
  await expect(layer).toHaveCSS("opacity", "1");
  await expect(layer).toHaveCSS("opacity", "0");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await tree.click();
  await expect(layer).toHaveCSS("opacity", "1");
  await expect(layer).toHaveCSS("mask-image", "none");
  await expect(layer).toHaveCSS("opacity", "0");
});
