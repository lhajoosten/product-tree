import { expect, test } from "@playwright/test";
import { fixture } from "./identity";

test("resolves System and restores the keyboard choice before startup", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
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
  await page.goto("/");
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
