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
    expect(await bounds(page.locator("[data-product-body]"))).toEqual(pending);
    expect(
      await page
        .locator("header img")
        .first()
        .evaluate((el) => el.getBoundingClientRect().left),
    ).toBeCloseTo(left, 0);
  });
}
