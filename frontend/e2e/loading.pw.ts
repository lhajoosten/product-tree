import { expect, test, type Locator } from "@playwright/test";
import { prepareLayouts } from "./layouts";

async function bounds(locator: Locator) {
  return locator.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height].map(Math.round);
  });
}

for (const [view, width] of [
  ["tree", 1366],
  ["backlog", 1440],
  ["sprint", 1440],
  ["releases", 1440],
  ["detail", 1920],
  ["tree", 414],
  ["detail", 320],
  ["backlog", 820],
  ["releases", 820],
  ["sprint", 750],
  ["detail", 1728],
] as const) {
  test(view + " keeps its content in place at " + width, async ({ page, baseURL }) => {
    const views = await prepareLayouts(page);
    const target = views.find((v) => v.name === view);
    if (!target) throw new Error("Missing fixture for " + view);
    await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
    await page.setViewportSize({ width, height: 900 });
    const body = page.locator('[data-boneyard="' + view + '"]');
    const logo = page.locator('[data-boneyard="' + view + '-header"] [data-boneyard-bone]').first();
    let pending: number[] = [];
    let left = 0;
    await page.route("**/api/auth/session", async (route) => {
      await expect(body).toBeVisible();
      pending = await bounds(body);
      left = await logo.evaluate((el) => el.getBoundingClientRect().left);
      await route.fallback();
    });
    await page.goto(target.destination);
    await expect(page.locator(target.ready).first()).toBeVisible();
    const loaded = await bounds(page.locator("[data-product-body]"));
    expect(loaded).toEqual(pending);
    if (width >= 1200) {
      const available = width - loaded[0] - 40;
      expect(loaded[2]).toBe(view === "detail" ? Math.min(1152, available) : available);
    }
    expect(
      await page
        .locator("header img")
        .first()
        .evaluate((el) => el.getBoundingClientRect().left),
    ).toBeCloseTo(left, 0);
  });
}
