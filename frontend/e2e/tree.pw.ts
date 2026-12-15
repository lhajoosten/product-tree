import { expect, test, type Page } from "@playwright/test";
import type { TreeSnapshot } from "../src/api/generated/types.gen";
import { zChangeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePostBody as change } from "../src/api/generated/zod.gen";
import { fixture, requestId, workspaceId } from "./identity";

const url = "/workspaces/" + workspaceId + "/products/" + requestId;
const product = { name: "Meal Picker", id: requestId };
const first = { name: "v1.0.0", id: crypto.randomUUID() };
const second = { name: "v1.1.0", id: crypto.randomUUID() };
const ordering = { name: "Ordering", id: crypto.randomUUID(), release_ids: [first.id, second.id] };
const checkout = {
  name: "Checkout",
  id: crypto.randomUUID(),
  epic_id: ordering.id,
  release_ids: [first.id, second.id],
};

async function open(page: Page, tree: TreeSnapshot, hash = "") {
  const state = await fixture(page);
  await page
    .context()
    .addCookies([{ url: "http://localhost:4179", name: "pt_session", value: "browser" }]);
  await page.route("**/api" + url, (route) => route.fulfill({ json: product }));
  await page.route("**/api" + url + "/tree", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: tree });
    const body = change.parse(route.request().postDataJSON());
    const item = { id: crypto.randomUUID(), name: "name" in body ? body.name : product.name };
    switch (body.kind) {
      case "release":
        tree.releases.push(item);
        break;
      case "epic":
        tree.epics.push({ ...item, release_ids: body.release_id ? [body.release_id] : [] });
        break;
      case "feature":
        tree.features.push({
          ...item,
          epic_id: body.epic_id,
          release_ids: body.release_id ? [body.release_id] : [],
        });
        break;
      case "pbi":
        tree.pbis.push({ ...item, feature_id: body.feature_id, release_id: body.release_id });
        break;
      case "background":
        tree.background = body.background;
        break;
      case "icon":
        tree.icon = body.icon;
        break;
      default:
        throw new Error("Unexpected planning operation");
    }
    return route.fulfill({ json: item });
  });
  await page.goto(url + hash);
  return state;
}

test("creates a planned path and reopens its feature for an unscheduled draft", async ({
  page,
}) => {
  const tree: TreeSnapshot = {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  };
  await open(page, tree);
  await page.getByRole("button", { name: "chef" }).click();
  await expect(page.getByRole("button", { name: "chef" })).toHaveAttribute("aria-pressed", "true");
  for (const [label, name] of [
    ["New release name", "v1.0.0"],
    ["New epic name", "Ordering"],
    ["New feature name", "Checkout"],
  ]) {
    const input = page.getByLabel(label);
    await input.fill(name);
    await input.press("Enter");
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await page.reload();
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  await expect(nav.getByText("Draft v1.0.0")).toBeVisible();
  await expect(page.getByText("0 PBIs", { exact: true }).first()).toBeVisible();
  await nav.getByRole("button", { name: "Unscheduled", exact: true }).press("Enter");
  await nav.getByRole("button", { name: "Expand Ordering" }).press("Space");
  await nav.getByRole("button", { name: "Checkout", exact: true }).last().press("Enter");
  await page.getByLabel("PBI title").fill("Pay");
  await page.getByRole("button", { name: "Create draft PBI" }).click();
  await expect(page.getByRole("heading", { name: "Pay" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "UnscheduledOrderingCheckoutPay",
  );
  expect(tree.pbis[0]).toMatchObject({ feature_id: tree.features[0].id, release_id: null });
});

test("paths use release and item identities independently of expansion", async ({ page }) => {
  const sibling = {
    ...ordering,
    id: crypto.randomUUID(),
    name: "Payments",
    release_ids: [first.id],
  };
  const other = {
    ...checkout,
    id: crypto.randomUUID(),
    epic_id: sibling.id,
    release_ids: [first.id],
  };
  const tree: TreeSnapshot = {
    background: "mountains",
    icon: "chef",
    releases: [first, second],
    epics: [ordering, sibling],
    features: [checkout, other],
    pbis: [],
  };
  const state = await open(page, tree, "#" + first.id + "/feature/" + checkout.id);
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await nav.getByRole("button", { name: "Expand Payments" }).press("Enter");
  await expect(crumbs).toContainText("v1.0.0OrderingCheckout");
  await nav.getByRole("button", { name: "Checkout", exact: true }).last().press("Enter");
  await expect(crumbs).toContainText("v1.0.0PaymentsCheckout");
  await page.reload();
  await expect(page).toHaveURL(url + "#" + first.id + "/feature/" + other.id);
  await expect(crumbs).toContainText("PaymentsCheckout");
  await crumbs.getByRole("button", { name: "Payments" }).press("Enter");
  await nav.getByRole("button", { name: "Expand v1.1.0" }).click();
  await nav.getByRole("button", { name: "Expand Ordering" }).last().click();
  await nav.getByRole("button", { name: "Checkout", exact: true }).last().click();
  await expect(page).toHaveURL(url + "#" + second.id + "/feature/" + checkout.id);
  await nav.getByRole("button", { name: "Collapse v1.1.0" }).click();
  await expect(crumbs).toContainText("v1.1.0OrderingCheckout");
  const divider = page.getByRole("slider", { name: "Explorer width" });
  const heading = page.getByRole("heading", { name: "Checkout" });
  const left = await heading.evaluate((el) => el.getBoundingClientRect().left);
  await divider.press("ArrowRight");
  await expect
    .poll(() => heading.evaluate((el) => el.getBoundingClientRect().left))
    .toBe(left + 16);
  const point = await divider.evaluate((el) => el.getBoundingClientRect());
  await page.mouse.move(point.x + 4, point.y + 12);
  await page.mouse.down();
  await page.mouse.move(point.x + 64, point.y + 12);
  await page.mouse.up();
  await expect
    .poll(() => heading.evaluate((el) => el.getBoundingClientRect().left))
    .toBe(left + 76);
  state.role = "viewer";
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.getByLabel("PBI title")).toHaveCount(0);
});

test("changes and clears the shared card without changing its icon", async ({ page }) => {
  const state = await open(page, {
    background: "mountains",
    icon: "chef",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByText("Coast", { exact: true }).click();
  await expect(page.locator(".banner .coast")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: /coast/i })).toBeChecked();
  await page.getByText("Blank", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /blank/i })).toBeChecked();
  await expect(page.getByRole("button", { name: "chef" })).toHaveAttribute("aria-pressed", "true");
  state.role = "viewer";
  await page.reload();
  await expect(page.locator(".banner")).toContainText(product.name);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.locator(".banner .vista, .banner .landscape")).toHaveCount(0);
});
