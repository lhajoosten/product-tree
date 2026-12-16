import { expect, test } from "@playwright/test";
import { fixture } from "./identity";

test("resolves System and restores the keyboard choice before startup", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/enroll");
  const theme = page.getByRole("combobox", { name: "Appearance" });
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
  await fixture(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/enroll");
  await page.evaluate(() => localStorage.setItem("product-tree.appearance", "invalid"));
  await page.reload();
  const theme = page.getByRole("combobox", { name: "Appearance" });
  await expect(theme).toHaveValue("system");
  await page.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    }),
  );
  await page.reload();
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
  await fixture(page);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.goto("/enroll");
  await page.getByRole("combobox", { name: "Appearance" }).selectOption("dark");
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
