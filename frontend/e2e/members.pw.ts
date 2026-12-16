import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { MemberSummary, Role } from "../src/api/generated/types.gen";
import { zWorkspaceRole } from "../src/api/generated/zod.gen";
import { fixture, problem, workspaceId, secondAccount } from "./identity";

const home = `/workspaces/${workspaceId}?tab=members`;
const path = `/api/workspaces/${workspaceId}/members`;
async function roster(page: Page, role: Role = "editor") {
  const state = await fixture(page);
  state.name = "Northstar Studio";
  const me: MemberSummary = { id: state.account, name: "Workspace owner", role: "owner" };
  const other: MemberSummary = { id: secondAccount, name: "Leo Park", role };
  const members = [me, other];
  const writes: string[] = [];
  await page.route("**" + path, (route) => route.fulfill({ json: members }));
  await page.route("**" + path + "/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const target = members.find((member) => url.pathname === path + "/" + member.id);
    if (!target) return problem(route, 404, "workspace_resource_not_found");
    const remove = request.method() === "DELETE";
    writes.push(request.method() + " " + target.id);
    if (!(await request.allHeaders()).cookie) return problem(route, 401, "authentication_required");
    if (state.role !== "owner") return problem(route, 403, "permission_denied");
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    if (url.searchParams.get("expected_role") !== target.role)
      return problem(route, 409, "identity_conflict");
    if (target.role === "owner" && members.filter((m) => m.role === "owner").length === 1)
      return problem(route, 409, "last_owner_required");
    if (remove) members.splice(members.indexOf(target), 1);
    else {
      expect(request.method()).toBe("PATCH");
      target.role = zWorkspaceRole.parse(request.postDataJSON()).role;
    }
    state.role = me.role;
    state.member = members.includes(me);
    return route.fulfill({ status: 204 });
  });
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  const manage = page.getByRole("button", { name: /Manage Leo Park/ });
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save role" });
  const remove = dialog.getByRole("button", { name: "Remove member", exact: true });
  return { state, me, other, members, writes, manage, dialog, save, remove };
}

test("locks the sole Owner and promotes the right account despite duplicate names", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 764 });
  const { other, writes, dialog, save } = await roster(page);
  other.name = "Workspace owner";
  await page.goto(home);
  await expect(page.getByText("Only Owner")).toBeVisible();
  await expect(page.getByText("You", { exact: true })).toHaveCount(1);
  const manage = page.getByRole("button", { name: /Manage Workspace owner/ });
  const table = page.getByRole("table", { name: "Workspace members" });
  await table.getByRole("button", { name: "Role" }).press("Enter");
  await expect(table.getByRole("columnheader", { name: "Role" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await expect(table.getByRole("row").nth(1)).toContainText(other.id);
  await expect(manage).toHaveCount(1);
  await manage.click();
  await expect(dialog).toContainText("Northstar Studio");
  await expect(dialog).toContainText("Editor");
  await dialog.getByLabel("Proposed role").selectOption("owner");
  expect(writes).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
  expect(writes).toEqual([]);
  await manage.click();
  await expect(dialog.getByLabel("Proposed role")).toHaveValue("editor");
  await dialog.getByLabel("Proposed role").selectOption("owner");
  await page.route(
    "**/members/" + other.id,
    async (route) => {
      await expect(save).toBeDisabled();
      await expect(page.getByText("Only Owner")).toBeVisible();
      await expect(page.getByText("Role saved.")).toHaveCount(0);
      await route.fallback();
    },
    { times: 1 },
  );
  await save.click();
  await expect(manage).toHaveCount(2);
  await expect(page.getByText("Only Owner")).toHaveCount(0);
  expect(writes).toEqual(["PATCH " + other.id]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("reviews an Owner removal and returns focus after cancellation and confirmation", async ({
  page,
}) => {
  const { manage, dialog, remove, writes, other } = await roster(page, "owner");
  await page.goto(home);
  await manage.click();
  await remove.click();
  await expect(dialog).toContainText("Leo Park");
  await expect(dialog).toContainText("Northstar Studio");
  await expect(dialog).toContainText(/lose access/i);
  await expect(dialog).toContainText(/invitations.*stop working/i);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(manage).toBeFocused();
  expect(writes).toEqual([]);
  await manage.click();
  await remove.click();
  await dialog.getByRole("button", { name: "Confirm removal" }).click();
  await expect(page.getByText("Only Owner")).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite member" })).toBeFocused();
  expect(writes).toEqual(["DELETE " + other.id]);
});

test("verifies self-demotion without replay and exits Members after saving", async ({ page }) => {
  const { state, me, dialog, save, writes } = await roster(page, "owner");
  state.freshlyVerified = false;
  await page.goto(home);
  await page.getByRole("button", { name: /Manage Workspace owner/ }).click();
  await dialog.getByLabel("Proposed role").selectOption("viewer");
  await expect(dialog).toContainText(/invitations.*stop working/i);
  await save.click();
  await expect(dialog).toContainText(/Verify.*Workspace owner.*Viewer/);
  await dialog.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(dialog).toContainText("Passkey verified");
  await expect(dialog.getByLabel("Proposed role")).toHaveValue("viewer");
  expect(writes).toEqual(["PATCH " + me.id]);
  await save.click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await expect(page.getByText(/Leo Park|Members|Settings/)).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test("refreshes after another Owner changes role before removal", async ({ page }) => {
  const { manage, dialog, remove, writes, other } = await roster(page);
  await page.goto(home);
  await manage.click();
  await remove.click();
  other.role = "owner";
  await dialog.getByRole("button", { name: "Confirm removal" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText(/review/i);
  await expect(manage).toBeFocused();
  await manage.click();
  await remove.click();
  await expect(dialog).toContainText(/invitations.*stop working/i);
  expect(writes).toHaveLength(1);
});

test("refreshes the last Owner lock after a concurrent demotion", async ({ page }) => {
  const { dialog, save, writes, other } = await roster(page, "owner");
  await page.goto(home);
  await page.getByRole("button", { name: /Manage Workspace owner/ }).click();
  await dialog.getByLabel("Proposed role").selectOption("editor");
  other.role = "viewer";
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Only Owner")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(/another Owner/i);
  expect(writes).toHaveLength(1);
});

test("hides private controls when the acting Owner loses access during review", async ({
  page,
}) => {
  const { state, manage, dialog, save, writes } = await roster(page);
  await page.goto(home);
  await manage.click();
  await dialog.getByLabel("Proposed role").selectOption("viewer");
  state.role = "editor";
  await save.click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await expect(page.getByRole("alert")).toContainText("no longer have permission");
  await expect(page.getByText(/Leo Park|Only Owner|Members/)).toHaveCount(0);
  expect(writes).toHaveLength(1);
});

test("discards a stale removal confirmation after passkey verification", async ({ page }) => {
  const { state, manage, dialog, remove, writes, other } = await roster(page);
  state.freshlyVerified = false;
  await page.goto(home);
  await manage.click();
  await remove.click();
  await dialog.getByRole("button", { name: "Confirm removal" }).click();
  await expect(dialog).toContainText(/Verify.*removing Leo Park/);
  other.role = "owner";
  await dialog.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText(/Review/);
  await expect(manage).toBeFocused();
  expect(writes).toHaveLength(1);
});

test("returns a verified removal to explicit confirmation", async ({ page }) => {
  const { state, manage, dialog, remove, writes } = await roster(page);
  state.freshlyVerified = false;
  await page.goto(home);
  await manage.click();
  await remove.click();
  const confirm = dialog.getByRole("button", { name: "Confirm removal" });
  await confirm.click();
  await dialog.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(dialog).toContainText("Passkey verified");
  await expect(confirm).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  expect(writes).toHaveLength(1);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(manage).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test("restores a role draft for the same account without sending it", async ({ page }) => {
  const { manage, dialog, save, writes } = await roster(page);
  await page.goto(home);
  await manage.click();
  const proposed = dialog.getByLabel("Proposed role");
  await proposed.selectOption("viewer");
  await page.context().clearCookies();
  await save.click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
  await expect(page.getByText("Leo Park")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(proposed).toHaveValue("viewer");
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
  expect(writes).toHaveLength(1);
});
