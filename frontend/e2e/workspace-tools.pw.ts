import { expect, test } from "@playwright/test";
import { requestId, workspaceId } from "./identity";
import { prepareLayouts } from "./layouts";

const product = "/workspaces/" + workspaceId + "/products/" + requestId;

test.beforeEach(async ({ page, baseURL }) => {
  await prepareLayouts(page);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  await page.goto(product + "?view=backlog");
  await expect(page.getByRole("heading", { name: "Product backlog" })).toBeVisible();
});

test("reopens a filtered backlog, resizes the inspector and jumps to a different PBI", async ({
  page,
}) => {
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  const views = page.getByRole("button", { name: /^Views\b/ });
  await search.fill("Invoice");
  await views.click();
  await page.getByLabel("View name").fill("Billing");
  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  await views.click();
  await page.getByRole("button", { name: /^Billing/ }).click();
  await expect(search).toHaveValue("Invoice");
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await expect(list.getByRole("heading")).toHaveCount(1);
  const row = list.getByRole("button", { name: "Invoice", exact: true });
  await row.click();
  const width = page.getByRole("slider", { name: "Inspector width" });
  await width.press("ArrowLeft");
  await expect(width).toHaveValue("430");
  await width.press("Escape");
  await expect(row).toBeFocused();
  await page.keyboard.press("Control+k");
  const commands = page.getByRole("combobox", { name: "Search work and commands" });
  await commands.fill("Checkout Card");
  await commands.press("Enter");
  await expect(page).toHaveURL(/#product\/pbi\//);
  await expect(page.getByRole("heading", { name: "Card", exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("Invoice");
});

test("a narrow product header opens commands and returns focus on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const launcher = page.getByRole("button", { name: "Find work and commands" });
  await launcher.click();
  await page.keyboard.press("Escape");
  await expect(launcher).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
