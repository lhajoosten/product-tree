import { test, expect } from "@playwright/test";
import { fixture, requestId, workspaceId } from "./identity";

test("recovery codes display once, require saved acknowledgment and support replacement", async ({
  page,
}) => {
  const state = await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 320, height: 740 });
  let issued = 0;
  const codes = ["EXAMPLE-TESTCODE-A", "EXAMPLE-TESTCODE-B"];
  const generation = () => (issued === 0 ? null : issued === 1 ? workspaceId : requestId);
  await page.route("**/api/accounts/me/recovery-codes", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        json: { account_id: state.account, generation: generation(), remaining: issued ? 2 : 0 },
      });
    expect(route.request().postDataJSON()).toEqual({
      expected_account_id: state.account,
      generation: generation(),
    });
    issued++;
    return route.fulfill({ json: { generation: generation(), codes } });
  });
  await page.goto("/security");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Generate recovery codes").press("Enter");
  await expect(page.getByText(codes[0])).toBeVisible();
  await expect(button("Finish")).toBeDisabled();
  await button("Copy codes").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(codes.join("\n"));
  const download = page.waitForEvent("download");
  await button("Download").click();
  expect((await download).suggestedFilename()).toBe("product-tree-recovery-codes.txt");
  await page.getByRole("checkbox").press("Space");
  await button("Finish").press("Enter");
  await page.reload();
  await expect(page.getByText("2 codes remaining")).toBeVisible();
  await expect(page.getByText(codes[0])).toHaveCount(0);
  await button("Replace recovery codes").click();
  await button("Cancel").click();
  expect(issued).toBe(1);
  await button("Replace recovery codes").click();
  await button("Confirm replacement").click();
  await expect(page.getByText(codes[0])).toBeVisible();
  expect(issued).toBe(2);
});
