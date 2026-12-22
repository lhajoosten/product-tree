import { delaySave } from "./delaySave";
import { initialPolicy } from "./layouts";
import { expect, test, type Page } from "@playwright/test";
import type { Idea, Specification, TreeSnapshot } from "../src/api/generated/types.gen";
import {
  zAssociationChange,
  zIntentRequest,
  zSelection,
  zBranchChange,
  zRefineIdeaBody,
  zIdeaInput,
  zEditIdea,
  zArchiveIdea,
  zObjectiveEdit,
  zNewNote,
  zProductIcon,
  zCardBackground,
  zPolicyUpdate,
  zEstimateEdit,
  zPolicyVersion,
  zReleaseAssignment,
  zSprintAssignment,
  zSprintTransfer,
  zNewSprint,
  zUpdateReleaseBody,
  zUpdateSprintBody,
  zSpecificationEdit,
  zGoalEdit,
  zTaskEdit,
  zBacklogSwap,
  zChangeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePostBody as change,
} from "../src/api/generated/zod.gen";
import { fixture, problem, requestId, workspaceId } from "./identity";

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

async function open(page: Page, tree: TreeSnapshot, hash = "", draft = emptySpecification()) {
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
        tree.pbis.push({
          ...item,
          priority: tree.pbis.length + 1,
          feature_id: body.feature_id,
          release_id: body.release_id,
        });
        break;
      case "plan_epic": {
        const epic = tree.epics.find((e) => e.id === body.epic_id);
        if (!epic) throw new Error("Missing epic");
        epic.release_ids.push(body.release_id);
        return route.fulfill({ json: { id: epic.id, name: epic.name } });
      }
      case "plan_feature": {
        const feature = tree.features.find((f) => f.id === body.feature_id);
        if (!feature) throw new Error("Missing feature");
        feature.release_ids.push(body.release_id);
        return route.fulfill({ json: { id: feature.id, name: feature.name } });
      }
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
  await page.route("**/api" + url + "/tree/pbis/*/specification", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: draft }) : route.fallback(),
  );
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
  await page.getByRole("link", { name: "Product settings" }).click();
  await page.getByRole("button", { name: "chef" }).click();
  await expect(page.getByRole("button", { name: "chef" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  for (const [label, name] of [
    ["New release name", "v1.0.0"],
    ["New epic name", "Ordering"],
    ["New feature name", "Checkout"],
  ]) {
    if (label === "New feature name")
      await page.getByRole("button", { name: "New feature", exact: true }).click();
    else if (label === "New epic name")
      await page.getByText("Add to v1.0.0", { exact: true }).click();
    else await page.getByRole("button", { name: "New release", exact: true }).click();
    const input = page.getByLabel(label);
    await input.fill(name);
    await input.press("Enter");
    if (label === "New feature name")
      await page.getByRole("button", { name: "Open feature", exact: true }).click();
    if (label === "New release name") {
      await page.getByRole("button", { name: "Open release" }).click();
      await page.getByRole("button", { name: "Overview", exact: true }).click();
      await page
        .getByLabel("Product hierarchy")
        .getByRole("button", { name, exact: true })
        .first()
        .click();
    }
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await page.reload();
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  await expect(nav.getByText("Draft v1.0.0")).toBeVisible();
  await expect(page.getByText("0 PBIs", { exact: true }).first()).toBeVisible();
  await nav.getByRole("button", { name: "Unscheduled", exact: true }).press("Enter");
  await nav.getByRole("button", { name: "Expand Ordering" }).press("Space");
  await nav.getByRole("button", { name: "Checkout", exact: true }).last().press("Enter");
  await page.getByRole("button", { name: "New PBI", exact: true }).click();
  await page.getByLabel("PBI title").fill("Pay");
  await page.getByRole("button", { name: "Create draft PBI" }).click();
  await page.getByRole("button", { name: "Open PBI", exact: true }).click();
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
  await page.getByRole("link", { name: "Product settings" }).click();
  await page.getByText("Coast", { exact: true }).click();
  await expect(page.locator("[data-slot=product-banner] [data-artwork=coast]")).toBeVisible();
  await expect(page.getByText("Product tree updated.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Product settings", exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: /coast/i })).toBeChecked();
  await page.getByText("Blank", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /blank/i })).toBeChecked();
  await expect(page.getByRole("button", { name: "chef" })).toHaveAttribute("aria-pressed", "true");
  state.role = "viewer";
  await page.reload();
  await expect(page.locator("[data-slot=product-banner]")).toContainText(product.name);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.locator("[data-slot=product-banner] [data-artwork]")).toHaveCount(0);
});

test("asks about the displayed specification from a narrow viewer page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { tree, item, link } = plan();
  const draft = { ...emptySpecification(), can_ask: true, revision: 3 };
  const state = await open(page, tree, link(first.id), draft);
  state.role = "viewer";
  await page.reload();
  const pending = delaySave();
  const endpoint = "**/pbis/" + item.id + "/specification/questions";
  await page.route(endpoint, async (route) => {
    await pending.promise;
    await route.fulfill({ json: { revision: 3, text: "<b>10:47</b>" } });
  });
  await page.getByRole("button", { name: "Ask about this specification" }).click();
  const ask = page.getByRole("button", { name: "Ask", exact: true });
  await expect(ask).toBeDisabled();
  await page.getByLabel("Your question").fill(" When do reservations close? ");
  const sent = page.waitForRequest(endpoint);
  await ask.click();
  const request = await sent;
  expect(request.method()).toBe("POST");
  expect(request.postDataJSON()).toEqual({ revision: 3, question: "When do reservations close?" });
  await expect(page.getByText("Reading the saved specification…")).toBeVisible();
  pending.resolve();
  await expect(page.getByText("<b>10:47</b>")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.route(endpoint, (route) => problem(route, 409, "specification_changed"));
  await ask.click();
  await expect(page.getByText("<b>10:47</b>")).toHaveCount(0);
  await expect(ask).toBeDisabled();
  draft.revision++;
  await page.getByRole("button", { name: "Reload specification" }).click();
  await expect(page.getByLabel("Your question")).toHaveCount(0);
});

test("isolates specification questions in the backlog inspector", async ({ page }) => {
  const tree = backlog();
  await open(page, tree, "?view=backlog", { ...emptySpecification(), can_ask: true });
  await page.route("**/specification/questions", (route) =>
    problem(route, 503, "agent_unavailable"),
  );
  await titles(page).getByRole("button", { name: "Card" }).click();
  const toggle = page.getByRole("button", { name: "Ask about this specification" });
  await toggle.click();
  const question = page.getByLabel("Your question");
  await question.fill("What is the goal?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByText(/Check that LM Studio/)).toBeVisible();
  await titles(page).getByRole("button", { name: "Invoice" }).click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(question).toHaveValue("");
  await expect(page.getByText(/Check that LM Studio/)).toHaveCount(0);
});

function plan() {
  const pbis = ["Card", "Cash", "Invoice"].map((name, index) => ({
    priority: 3 - index,
    id: crypto.randomUUID(),
    name,
    feature_id: checkout.id,
    release_id: first.id,
  }));
  const tree: TreeSnapshot = {
    icon: "chef",
    background: "coast",
    releases: [first, second],
    epics: [ordering],
    features: [checkout],
    pbis,
  };
  const item = tree.pbis[2];
  const link = (scope: string) => "#" + scope + "/pbi/" + item.id;
  const api = "**/api" + url + "/tree/pbis/" + item.id + "/release";
  return { tree, item, link, api };
}

for (const width of [320, 390, 739, 740, 750, 768, 820, 1366, 1440, 1728, 1920]) {
  test("aligns the explorer banner at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, plan().tree);
    const banner =
      width < 740
        ? page.getByRole("button", { name: "Explorer", exact: true })
        : page.locator('[data-slot="product-banner"]');
    const loaded = await banner.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    let difference: number | undefined;
    await page.route("**/api/auth/session", async (route) => {
      const bones = page.locator('[data-boneyard="tree-explorer"] [data-boneyard-bone]');
      await expect(bones.first()).toBeVisible();
      difference = await bones.evaluateAll(
        (elements, target) =>
          Math.min(
            ...elements.map((el) => {
              const rect = el.getBoundingClientRect();
              return Math.max(
                Math.abs(rect.width - target.width),
                Math.abs(rect.height - target.height),
                Math.abs(rect.x - target.x),
                Math.abs(rect.y - target.y),
              );
            }),
          ),
        loaded,
      );
      await route.fallback();
    });
    await page.reload();
    await expect(banner).toBeVisible();
    expect(difference).toBeLessThan(8);
  });
}

test("keeps the selected PBI visible while its draft loads", async ({ page }) => {
  const { tree, item, link } = plan();
  await open(page, tree);
  const placeholder = page.locator('[data-boneyard="draft"]');
  let top = 0;
  const skeleton = page.locator('[data-boneyard="draft"] [data-boneyard-bone]').first();
  await page.route("**/api" + url + "/tree/pbis/*/specification", async (route) => {
    await expect(page.getByRole("heading", { level: 1, name: item.name })).toBeVisible();
    await expect(skeleton).toBeVisible();
    top = await placeholder.evaluate((el) => el.getBoundingClientRect().top);
    await route.fallback();
  });
  await page.goto(url + link(first.id));
  await expect(page.getByRole("heading", { name: "Specification", exact: true })).toBeVisible();
  await expect(skeleton).toHaveCount(0);
  expect(
    await page.locator('[data-layout="draft"]').evaluate((el) => el.getBoundingClientRect().top),
  ).toBe(top);
});

test("moves one PBI, preserves old bookmarks and keeps both release counts accurate", async ({
  page,
}) => {
  const { tree, item, link, api } = plan();
  const gate = delaySave();
  await page.route(api, async (route) => {
    await gate.promise;
    expect(route.request().method()).toBe("PUT");
    const body = zReleaseAssignment.parse(route.request().postDataJSON());
    expect(body.expected_release_id).toBe(item.release_id);
    item.release_id = body.release_id;
    return route.fulfill({ status: 204 });
  });
  const state = await open(page, tree, link(first.id));
  const picker = page.getByRole("combobox", { name: "Move to" });
  const save = page.getByRole("button", { name: "Save assignment" });
  await expect(picker).toHaveValue(first.id);
  await expect(save).toBeDisabled();
  await picker.selectOption(second.id);
  await save.click();
  await expect(save).toHaveAttribute("aria-busy", "true");
  await expect(page).toHaveURL(url + link(first.id));
  await expect(page.getByRole("heading", { name: item.name })).toBeVisible();
  gate.resolve();
  await expect(page).toHaveURL(url + link(second.id));
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs).toContainText("v1.1.0OrderingCheckoutInvoice");
  await page.goto(url + link(first.id));
  await page.reload();
  await expect(page).toHaveURL(url + link(second.id));
  await expect(page.getByRole("heading", { name: item.name })).toBeVisible();
  await crumbs.getByRole("button", { name: product.name }).click();
  await page.getByRole("button", { name: "Releases", exact: true }).click();
  await expect(page.getByRole("region", { name: first.name, exact: true })).toContainText(
    "0 of 2 done",
  );
  await expect(page.getByRole("region", { name: second.name, exact: true })).toContainText(
    "0 of 1 done",
  );
  await page.goto(url + link(second.id));
  await picker.selectOption("");
  await save.click();
  await expect(page).toHaveURL(url + link("unscheduled"));
  await expect(crumbs).toContainText("UnscheduledOrderingCheckoutInvoice");
  await page.goto(url + link("product"));
  await picker.selectOption(first.id);
  await save.click();
  await expect(save).toBeDisabled();
  const savedRelease = page.getByRole("paragraph").filter({ hasText: first.name });
  await expect(savedRelease).toHaveText(first.name);
  await expect(savedRelease).toBeVisible();
  await expect(page).toHaveURL(url + link("product"));
  state.role = "viewer";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Planned release" })).toBeVisible();
  await expect(picker).toHaveCount(0);
});

test("reviews the latest assignment after a stale save without replaying it", async ({ page }) => {
  const { tree, item, link, api } = plan();
  let attempts = 0;
  await page.route(api, (route) => {
    attempts++;
    item.release_id = null;
    return problem(route, 409, "assignment_changed");
  });
  await open(page, tree, link(first.id));
  const picker = page.getByRole("combobox", { name: "Move to" });
  await picker.selectOption(second.id);
  await page.getByRole("button", { name: "Save assignment" }).click();
  await expect(page.getByRole("alert")).toContainText("planned release changed");
  await expect(page).toHaveURL(url + link("unscheduled"));
  await expect(picker).toHaveValue("");
  expect(attempts).toBe(1);
});

function backlog() {
  const { tree } = plan();
  const delivery = { id: crypto.randomUUID(), name: "Delivery", release_ids: [first.id] };
  const shipping = {
    id: crypto.randomUUID(),
    name: "Shipping",
    epic_id: delivery.id,
    release_ids: [first.id],
  };
  tree.epics.push(delivery);
  tree.features.push(shipping);
  tree.pbis[1] = { ...tree.pbis[1], name: "Address", feature_id: shipping.id };
  tree.pbis.push({
    id: crypto.randomUUID(),
    name: "Refund",
    priority: 4,
    release_id: null,
    feature_id: checkout.id,
  });
  return tree;
}

const backlogApi = "**/api" + url + "/tree/backlog";
const epicLink = "#" + first.id + "/epic/" + ordering.id;
function titles(page: Page) {
  return page.getByRole("list", { name: "Prioritized PBIs" }).getByRole("heading");
}

test("swaps visible priorities, keeping hidden slots, selection and release membership", async ({
  page,
}) => {
  const tree = backlog();
  await page.route(backlogApi, (route) => {
    expect(route.request().method()).toBe("PUT");
    const { item, neighbor } = zBacklogSwap.parse(route.request().postDataJSON());
    const a = tree.pbis.find((p) => p.id === item.id);
    const b = tree.pbis.find((p) => p.id === neighbor.id);
    if (!a || !b) throw new Error("Missing PBI");
    expect(a).toMatchObject(item);
    expect(b).toMatchObject(neighbor);
    [a.priority, b.priority] = [b.priority, a.priority];
    return route.fulfill({ status: 204 });
  });
  const state = await open(page, tree, epicLink);
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await expect(crumbs).toContainText("v1.0.0Ordering");
  await expect(titles(page)).toHaveText(["Card", "Invoice"]);
  await page.getByRole("button", { name: "Move Invoice up" }).press("Enter");
  await expect(titles(page)).toHaveText(["Invoice", "Card"]);
  await crumbs.getByRole("button", { name: first.name }).click();
  await page.reload();
  await expect(titles(page)).toHaveText(["Invoice", "Address", "Card"]);
  await nav.getByRole("button", { name: second.name, exact: true }).click();
  await expect(page.getByText("No PBIs in this selection.")).toBeVisible();
  await expect(crumbs).toContainText(second.name);
  await expect(titles(page)).toHaveCount(0);
  await crumbs.getByRole("button", { name: product.name }).click();
  await expect(titles(page)).toHaveText(["Refund", "Invoice", "Address", "Card"]);
  await page.getByRole("button", { name: "Move Refund down" }).click();
  await expect(titles(page)).toHaveText(["Invoice", "Refund", "Address", "Card"]);
  state.role = "viewer";
  await page.reload();
  await expect(titles(page)).toHaveText(["Invoice", "Refund", "Address", "Card"]);
  await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await nav.getByRole("button", { name: "Unscheduled", exact: true }).click();
  await expect(titles(page)).toHaveText(["Refund"]);
  await page.getByRole("button", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { name: product.name, exact: true })).toBeVisible();
  await page.goBack();
  await expect(titles(page)).toHaveText(["Refund"]);
});

test("priority retry and subsequent saves share one confirmation", async ({ page }) => {
  const { tree } = plan();
  let writes = 0;
  await page.route(backlogApi, (route) => {
    if (++writes === 1) return problem(route, 409, "backlog_changed");
    const [a, b] = tree.pbis;
    [a.priority, b.priority] = [b.priority, a.priority];
    return route.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=backlog");
  const move = (direction: string) =>
    page.getByRole("button", { name: "Move Card " + direction }).press("Enter");
  await move("down");
  await expect(page.getByRole("alert")).toContainText("backlog changed");
  await move("down");
  const notice = page.getByText("Backlog priority updated.");
  await expect(notice).toBeVisible();
  await expect(page.getByText(/backlog changed/)).toBeHidden();
  // Keyboard activation must wait for the refreshed order to unlock both arrows.
  await expect(page.getByRole("button", { name: "Move Card up" })).toBeEnabled();
  await move("up");
  await expect(titles(page)).toHaveText(["Card", "Cash", "Invoice"]);
  await expect(page.getByRole("button", { name: "Move Card down" })).toBeEnabled();
  expect(writes).toBe(3);
  await expect(notice).toHaveCount(1);
});

test("rejected priority changes refresh the saved order without widening the scope", async ({
  page,
}) => {
  const tree = backlog();
  let writes = 0;
  await page.route(backlogApi, (route) => {
    writes++;
    tree.pbis[0].priority = 1;
    tree.pbis[2].priority = 3;
    return problem(route, 409, "backlog_changed");
  });
  await open(page, tree, epicLink);
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await expect(titles(page)).toHaveText(["Card", "Invoice"]);
  await page.getByRole("button", { name: "Move Card down" }).click();
  await expect(page.getByRole("alert")).toContainText("backlog changed");
  await expect(page.getByText("Backlog priority updated.")).toHaveCount(0);
  await expect(titles(page)).toHaveText(["Invoice", "Card"]);
  expect(writes).toBe(1);
});

test("Overview and parent breadcrumbs keep the selected branch and backlog search on Back", async ({
  page,
}) => {
  const hash = "#product/feature/" + checkout.id;
  await open(page, backlog(), hash);
  const tabs = page.getByRole("navigation", { name: "Product views" });
  await expect(tabs.getByRole("button", { name: "Overview" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await tabs.getByRole("button", { name: "Backlog" }).press("Enter");
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  await search.fill("Invoice");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await crumbs.getByRole("button", { name: "Ordering" }).press("Enter");
  await expect(crumbs.getByRole("button", { name: "Ordering" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page.goBack();
  await expect(page).toHaveURL(url + "?view=backlog" + hash);
  await expect(crumbs.getByRole("button", { name: "Checkout" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(search).toHaveValue("Invoice");
  await expect(titles(page)).toHaveText(["Invoice"]);
});

test("item actions preserve the list origin and only dismiss the innermost popover", async ({
  page,
}) => {
  const tree = backlog();
  await open(page, tree, "?view=backlog" + epicLink);
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  const trigger = list.getByRole("button", { name: "Actions for Card" });
  await trigger.press("Enter");
  const actions = page.getByRole("group", { name: "Actions for Card" });
  await expect(actions.getByRole("button")).toHaveText([
    "Open full PBI",
    "View backlog",
    "Rename",
    "Move to…",
    "Change priority…",
    "Duplicate…",
    "Archive…",
    "Delete…",
  ]);
  await expect(actions.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await titles(page).getByRole("button", { name: "Card" }).click();
  const panel = page.getByRole("dialog", { name: "Card" });
  const inside = panel.getByRole("button", { name: "Actions for Card" });
  await inside.press("Enter");
  await expect(actions.getByRole("button")).toHaveText([
    "Open full PBI",
    "View backlog",
    "Rename",
    "Move to…",
    "Change priority…",
    "Duplicate…",
    "Archive…",
    "Delete…",
  ]);
  await page.keyboard.press("Escape");
  await expect(inside).toBeFocused();
  await inside.press("Enter");
  await actions.getByRole("button", { name: "Open full PBI" }).press("Enter");
  await page.getByRole("button", { name: "Back to backlog" }).click();
  await expect(page).toHaveURL(url + "?view=backlog" + epicLink);
  await expect(titles(page).getByRole("button", { name: "Card" })).toBeFocused();
  await trigger.click();
  await actions.getByRole("button", { name: "Open full PBI" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Card" })).toBeVisible();
  await page.getByRole("button", { name: "Back to backlog" }).click();
  await expect(page).toHaveURL(url + "?view=backlog" + epicLink);
});

test.describe("touch item actions", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } });
  test("keeps actions inside the screen and follows the selected feature", async ({ page }) => {
    await open(page, backlog());
    const explorer = page.getByRole("button", { name: "Explorer", exact: true });
    await explorer.tap();
    const nav = page.getByRole("navigation", { name: "Product hierarchy" });
    await nav.getByRole("button", { name: "Expand Ordering" }).tap();
    const more = nav.getByRole("button", { name: "Actions for Checkout" });
    await more.tap();
    const group = nav.getByRole("group", { name: "Actions for Checkout" });
    await expect(group).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    await more.tap();
    await group.getByRole("button", { name: "View backlog" }).tap();
    await expect(explorer).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("button", { name: "Clear branch Checkout" })).toBeVisible();
    await titles(page).getByRole("button", { name: "Card" }).tap();
    const dialog = page.getByRole("dialog", { name: "Card" });
    await dialog.getByRole("button", { name: "Actions for Card" }).tap();
    await expect(dialog.getByRole("group", { name: "Actions for Card" })).toBeInViewport({
      ratio: 1,
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
  });
});

test("board actions open the same PBI without expanding execution controls", async ({ page }) => {
  const tree = sprintTree();
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [tree.pbis[0].id] };
  tree.sprints = [sprint];
  await open(page, tree, "?view=sprint&sprint=" + sprint.id + "&board=true");
  const card = page.getByRole("article", { name: "Card", exact: true });
  await page.getByRole("button", { name: "Show individual tasks" }).click();
  await expect(page.getByText("0 of 0 tasks completed · 1 PBI without tasks")).toBeVisible();
  await expect(card.getByText("PBI without tasks")).toBeVisible();
  await page.getByRole("button", { name: "Group by PBI" }).click();
  await card.getByRole("button", { name: "Actions for Card" }).press("Enter");
  await expect(card.getByRole("button", { name: "Card", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await card.getByRole("button", { name: "Open full PBI", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Card" })).toBeVisible();
});

test("inspect a PBI below the fold and return to the same filtered row", async ({ page }) => {
  const tree = backlog();
  for (let i = 5; i <= 45; i++)
    tree.pbis.push({ ...tree.pbis[0], name: "Payment " + i, id: crypto.randomUUID(), priority: i });
  await open(page, tree, "?view=backlog" + epicLink);
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  await search.fill("payment");
  const row = titles(page).getByRole("button", { name: "Payment 12", exact: true });
  await row.evaluate((element) => element.scrollIntoView({ block: "center" }));
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const content = page.getByRole("region", { name: "Product content" });
  const offset = () => content.evaluate((element) => element.scrollTop);
  const y = await offset();
  await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("complementary")).toBeInViewport({ ratio: 1 });
  expect(y).toBeGreaterThan(0);
  const panel = page.getByRole("dialog", { name: "Payment 12" });
  for (const keyboard of [true, false]) {
    await row.press("Enter");
    const close = panel.getByRole("button", { name: "Close details" });
    await expect(close).toBeFocused();
    await expect(panel).toContainText(first.name);
    await expect(panel).toContainText("Checkout");
    expect(await offset()).toBe(y);
    if (keyboard) await page.keyboard.press("Escape");
    else await close.click();
    await expect(row).toBeFocused();
    await expect(panel).toHaveCount(0);
    expect(await offset()).toBe(y);
    expect(page.url().endsWith("?view=backlog" + epicLink)).toBe(true);
  }
  await row.click();
  await panel.getByRole("button", { name: "Open full PBI" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Payment 12" })).toBeInViewport();
  expect(await offset()).toBe(0);
  await page.getByRole("button", { name: "Back to backlog" }).click();
  await expect(search).toHaveValue("payment");
  await expect(row).toBeFocused();
  expect(await offset()).toBe(y);
  expect(page.url().endsWith("?view=backlog" + epicLink)).toBe(true);
});

test("narrow product pages keep navigation above long content", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, backlog(), "?view=backlog");
  await titles(page).last().scrollIntoViewIfNeeded();
  await expect(titles(page).last()).toBeInViewport();
  await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(640);
});

test("inspect the latest selection across a delayed save and clear it on scope change", async ({
  page,
}) => {
  const tree = backlog();
  let finish: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(backlogApi, async (route) => {
    await pending;
    tree.pbis[0].priority = 1;
    tree.pbis[2].priority = 3;
    await route.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=backlog" + epicLink);
  await page.getByRole("button", { name: "Move Card down" }).click();
  const list = titles(page);
  await expect(list).toHaveText(["Invoice", "Card"]);
  await expect(page.getByRole("button", { name: "Move Card up" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Move Card down" })).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(page.locator('button[aria-busy="true"]')).toHaveCount(1);
  await list.getByRole("button", { name: "Card" }).click();
  await expect(page.getByRole("dialog", { name: "Card" })).toBeVisible();
  await list.getByRole("button", { name: "Invoice" }).click();
  const panel = page.getByRole("dialog", { name: "Invoice" });
  await expect(panel).toContainText("1 of 2");
  const confirmation = page.getByText("Backlog priority updated.", { exact: true });
  await expect(confirmation).toHaveCount(0);
  finish();
  await expect(confirmation).toBeVisible();
  await expect(page.getByRole("button", { name: "Move Card up" })).toBeEnabled();
  await expect(panel).toContainText("1 of 2");
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("button", { name: first.name })
    .click();
  await expect(titles(page)).toHaveCount(3);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("inspect an unscheduled PBI on mobile as a viewer and open the full item", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const tree = backlog();
  const state = await open(page, tree, "?view=backlog#product");
  state.role = "viewer";
  await page.reload();
  const row = titles(page).getByRole("button", { name: "Refund" });
  await row.click();
  const panel = page.getByRole("dialog", { name: "Refund" });
  await expect(panel).toContainText("Unscheduled");
  await expect(panel.getByRole("button", { name: "Edit goal" })).toHaveCount(0);
  await expect(panel.getByText("Edit planning")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await row.click();
  await panel.getByRole("button", { name: "Open full PBI" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Refund" })).toBeInViewport();
  expect(new URL(page.url()).hash).toBe("#product/pbi/" + tree.pbis[3].id);
});

function emptySpecification(): Specification {
  return {
    revision: 0,
    goal: "",
    scope: "",
    rules: "",
    examples: "",
    questions: "",
    criteria: [],
    tasks: [],
  };
}

async function specificationFixture(page: Page, fromBacklog = false) {
  const { tree, item, link } = plan();
  const endpoint = "**/api" + url + "/tree/pbis/" + item.id + "/specification";
  const draft = emptySpecification();
  await page.route(endpoint, (route) => {
    const body = zSpecificationEdit
      .or(zTaskEdit)
      .or(zGoalEdit)
      .parse(route.request().postDataJSON());
    if (body.revision !== draft.revision) return problem(route, 409, "specification_changed");
    if (body.kind === "goal") {
      expect(route.request().postDataJSON()).toEqual({
        kind: "goal",
        goal: body.goal,
        revision: body.revision,
      });
      draft.goal = body.goal;
    } else if (body.kind === "specification") {
      const { goal, scope, rules, examples, questions } = body;
      Object.assign(draft, { goal, scope, rules, examples, questions });
      draft.criteria = body.criteria.map((c) => ({
        id: c.id ?? crypto.randomUUID(),
        text: c.text,
      }));
    } else {
      const { name, limits, criterion_ids } = body;
      const id = body.id ?? crypto.randomUUID();
      draft.tasks = [
        ...draft.tasks.filter((t) => t.id !== id),
        { id, name, change: body.change, limits, criterion_ids },
      ];
      tree.tasks = draft.tasks.map((t) => ({ id: t.id, name: t.name, pbi_id: item.id }));
    }
    draft.revision++;
    return route.fulfill({ json: draft });
  });
  const state = await open(
    page,
    tree,
    fromBacklog ? "?view=backlog#product" : link(first.id),
    draft,
  );
  return { draft, state, tree, item };
}

test("edit a draft and follow two tasks with distinct links to matching criteria", async ({
  page,
}) => {
  const { draft, state } = await specificationFixture(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.getByText(/No tasks yet/)).toBeVisible();
  let reads = 0;
  let trees = 0;
  page.on("request", (request) => {
    if (request.method() !== "GET") return;
    if (request.url().endsWith("/specification")) reads++;
    if (request.url().endsWith("/tree")) trees++;
  });
  await button("Edit specification").click();
  await page
    .getByRole("textbox", { name: "Goal", exact: true })
    .fill("Reserve the last portion once");
  await page.getByLabel("Examples").fill("First request succeeds. Second request conflicts.");
  for (const number of [1, 2]) {
    await button("Add criterion").click();
    await page.getByRole("textbox", { name: "AC" + number, exact: true }).fill("Report the result");
  }
  await button("Save specification").click();
  await expect(page.getByText(/No tasks yet/)).toBeVisible();
  expect(trees).toBe(0);
  expect(reads).toBe(0);
  const taskNames = ["Reserve portion", "Report conflict"];
  for (const [index, name] of taskNames.entries()) {
    await button("Add task").click();
    await page.getByLabel("Task name").fill(name);
    await page.getByLabel("Intended change").fill("Implement " + name);
    await page.getByLabel("Limits").fill("Keep receipts");
    await page.getByRole("checkbox").nth(index).check();
    await button("Save task").click();
    await expect(button("Add task")).toBeVisible();
  }
  expect(trees).toBe(2);
  expect(reads).toBe(0);
  expect(draft.tasks.map((t) => t.criterion_ids)).toEqual(draft.criteria.map((c) => [c.id]));
  await page.reload();
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  for (const [index, name] of taskNames.entries()) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
      "Invoice" + name,
    );
    await expect(page.getByText("Implement " + name)).toBeVisible();
    await expect(page.getByText("AC" + (index + 1), { exact: true })).toBeVisible();
    await expect(page.getByText("Report the result", { exact: true })).toHaveCount(1);
  }
  await button("Edit task").click();
  await page.getByLabel("Limits").fill("No automatic retry");
  await button("Save task").click();
  await expect(page.getByText("No automatic retry")).toBeVisible();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByText("No automatic retry")).toBeVisible();
  await expect(button("Edit task")).toHaveCount(0);
  await nav.getByRole("button", { name: "Invoice", exact: true }).click();
  await expect(page.getByText("First request succeeds. Second request conflicts.")).toBeVisible();
  await expect(button("Edit specification")).toHaveCount(0);
});

test("a stale save keeps local edits for review", async ({ page }) => {
  const { draft } = await specificationFixture(page);
  await page.getByRole("button", { name: "Edit specification" }).click();
  await page.getByRole("textbox", { name: "Goal", exact: true }).fill("Local changes");
  draft.goal = "Newer changes";
  draft.revision++;
  await page.getByRole("button", { name: "Save specification" }).click();
  await expect(page.getByRole("alert")).toContainText("draft changed");
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveValue(
    "Local changes",
  );
  await page.route("**/tree/pbis/*/specification", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Review saved version" }).click();
  await expect(page.getByText("Could not load the saved version.")).toBeVisible();
  await page.getByRole("button", { name: "Review saved version" }).click();
  await expect(page.getByText("Newer changes")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveValue(
    "Local changes",
  );
  await page.getByRole("button", { name: "Discard edits and use saved version" }).click();
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveCount(0);
  await expect(page.getByText("Newer changes")).toBeVisible();
  expect(draft.goal).toBe("Newer changes");
});

test("dirty editors guard navigation and allow deliberate cancellation", async ({ page }) => {
  await specificationFixture(page);
  const card = page
    .getByRole("navigation", { name: "Product hierarchy" })
    .getByRole("button", { name: "Card", exact: true });
  await page.getByRole("button", { name: "Edit specification" }).click();
  await page.getByRole("textbox", { name: "Goal", exact: true }).fill("Unsaved");
  page.once("dialog", (dialog) => dialog.dismiss());
  await card.click();
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveValue("Unsaved");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("No goal yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add task" }).click();
  await page.getByLabel("Task name").fill("Unsaved task");
  page.once("dialog", (dialog) => dialog.accept());
  await card.click();
  await expect(page.getByRole("heading", { name: "Card", level: 1 })).toBeVisible();
});

for (const edit of ["Edit specification", "Edit goal"]) {
  test("same-PBI task shortcut respects the discard decision for " + edit, async ({ page }) => {
    await specificationFixture(page);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button(edit).click();
    await page.getByRole("textbox", { name: "Goal", exact: true }).fill("Unsaved specification");
    async function shortcut(discard: boolean) {
      await button("Create work").click();
      page.once("dialog", (dialog) => (discard ? dialog.accept() : dialog.dismiss()));
      await button("Continue to Task").click();
    }
    await shortcut(false);
    await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveValue(
      "Unsaved specification",
    );
    await shortcut(true);
    await expect(button("Add task")).toBeFocused();
    await button("Add task").click();
    await expect(page.getByLabel("Task name")).toBeFocused();
  });
}
test("inspector checks unsaved goal edits when closing or switching rows", async ({ page }) => {
  await specificationFixture(page, true);
  const rows = titles(page).getByRole("button", { name: "Invoice" });
  await rows.click();
  const panel = page.getByRole("dialog", { name: "Invoice" });
  await panel.getByRole("button", { name: "Edit goal" }).click();
  const input = panel.getByRole("textbox", { name: "Goal", exact: true });
  await input.fill("Keep me");
  page.once("dialog", (dialog) => dialog.dismiss());
  await panel.getByRole("button", { name: "Close details" }).click();
  await expect(input).toHaveValue("Keep me");
  page.once("dialog", (dialog) => dialog.dismiss());
  await titles(page).locator("[data-row-id][aria-expanded=false]").first().click();
  await expect(input).toHaveValue("Keep me");
  page.once("dialog", (dialog) => dialog.accept());
  await panel.getByRole("button", { name: "Close details" }).click();
  await expect(rows).toBeFocused();
});

function sprintTree() {
  const tree = backlog();
  tree.features[1].release_ids = [second.id];
  tree.epics[1].release_ids = [second.id];
  tree.pbis[1].release_id = second.id;
  return tree;
}

test("plan a sprint across releases and keep the selected feature across views", async ({
  page,
}) => {
  const tree = sprintTree();
  const removal = delaySave();
  const original = structuredClone(tree.pbis);
  const sprint = { id: crypto.randomUUID(), name: "Delivery week", pbi_ids: new Array<string>() };
  await page.route("**/api" + url + "/tree/sprints", (route) => {
    expect(zNewSprint.parse(route.request().postDataJSON()).name).toBe(sprint.name);
    tree.sprints = [sprint];
    return route.fulfill({ json: { id: sprint.id, name: sprint.name } });
  });
  await page.route("**/api" + url + "/tree/pbis/*/sprint", async (route) => {
    const assignment = zSprintAssignment.parse(route.request().postDataJSON());
    expect(assignment.sprint_id).toBe(sprint.id);
    const id = route.request().url().split("/").at(-2);
    if (!id) throw new Error("Missing PBI");
    if (assignment.included) sprint.pbi_ids.push(id);
    else {
      await removal.promise;
      sprint.pbi_ids = sprint.pbi_ids.filter((value) => value !== id);
    }
    return route.fulfill({ status: 204 });
  });
  const state = await open(page, tree);
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Sprints");
  await page.getByLabel("Sprint name").fill(sprint.name);
  await click("Create sprint");
  const picker = page.getByRole("combobox", { name: "Selected sprint" });
  await expect(picker).toHaveValue(sprint.id);
  await picker.focus();
  await expect(picker).toHaveCSS("outline-offset", "0px");
  await expect(picker).toHaveCSS("border-width", "1px");
  await click("Planning");
  for (const name of ["Card", "Address"]) {
    page.once("dialog", (dialog) => dialog.accept());
    await click("Add " + name + " to " + sprint.name);
    await expect(
      page.getByRole("button", { name: "Remove " + name + " from " + sprint.name }),
    ).toBeEnabled();
  }
  await click("List");
  const planned = page.getByRole("list", { name: "Sprint PBIs" }).getByRole("heading");
  await expect(planned).toHaveText(["Card", "Address"]);
  await page.getByLabel("Group tree").selectOption("release");
  await click("Expand " + first.name);
  await click("Expand Ordering");
  await click("Checkout");
  await expect(planned).toHaveText(["Card"]);
  await click("Backlog");
  await expect(titles(page)).toHaveText(["Card", "Invoice"]);
  await click("Overview");
  await expect(page.getByRole("heading", { level: 1, name: product.name })).toBeVisible();
  await page.goBack();
  await expect(titles(page)).toHaveText(["Card", "Invoice"]);
  await expect(page.getByRole("button", { name: "Clear branch Checkout" })).toBeVisible();
  await click("Sprints");
  await page.reload();
  await expect(planned).toHaveText(["Card"]);
  page.once("dialog", (dialog) => dialog.accept());
  await click("Remove Card from " + sprint.name);
  await expect(page.getByText("No sprint PBIs in this selection.")).toBeVisible();
  await expect(page.getByText("0 of 2 PBIs in this sprint")).toBeVisible();
  expect(sprint.pbi_ids).toHaveLength(2);
  removal.resolve();
  await expect(page.getByText("PBI removed from sprint.")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("button", { name: product.name })
    .click();
  await page.reload();
  await expect(planned).toHaveText(["Address"]);
  expect(tree.pbis).toEqual(original);
  state.role = "viewer";
  await page.reload();
  await expect(planned).toHaveText(["Address"]);
  await expect(page.getByRole("button", { name: /^Remove |Planning|New sprint/ })).toHaveCount(0);
  await click("Backlog");
  await expect(titles(page)).toHaveText(["Refund", "Card", "Address", "Invoice"]);
});

test("refresh sprint conflicts without moving a PBI out of another plan", async ({ page }) => {
  const tree = sprintTree();
  const one = { id: crypto.randomUUID(), name: "First", pbi_ids: new Array<string>() };
  const two = { id: crypto.randomUUID(), name: "Second", pbi_ids: new Array<string>() };
  tree.sprints = [one, two];
  const gate = delaySave();
  let writes = 0;
  await page.route("**/api" + url + "/tree/pbis/" + tree.pbis[0].id + "/sprint", async (route) => {
    await gate.promise;
    writes++;
    two.pbi_ids.push(tree.pbis[0].id);
    return problem(route, 409, "sprint_conflict");
  });
  await open(page, tree, "?view=sprint&sprint=" + one.id);
  await page.getByRole("button", { name: "Planning" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Add Card to First" }).click();
  await expect(page.getByText("1 of 4 PBIs in this sprint")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Card from First" })).toBeDisabled();
  gate.resolve();
  await expect(page.getByRole("alert")).toContainText("another sprint");
  await expect(page.getByText("0 of 4 PBIs in this sprint")).toBeVisible();
  const transfer = page.getByRole("button", { name: "Move Card from Second to First" });
  await expect(transfer).toBeVisible();
  await expect(transfer).toHaveText("Move from Second");
  await expect(page.getByRole("button", { name: "Add Card to First" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Selected sprint" }).selectOption(two.id);
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove Card from Second" })).toBeVisible();
  expect(writes).toBe(1);
});

test("previews changes, discards stale previews and shows saved rules to Editors", async ({
  page,
}) => {
  const { tree, item } = plan();
  let current = zPolicyVersion.parse(initialPolicy);
  await page.route("**/api" + url + "/policy", async (route) => {
    if (route.request().method() === "PUT") {
      const body = zPolicyUpdate.parse(route.request().postDataJSON());
      expect(body.affected).toEqual([item.id]);
      expect(body.reason).toBe("Require a second person");
      current = { revision: body.revision + 1, rules: body.rules };
    } else {
      await expect(
        page.locator('[data-boneyard="policy"] [data-boneyard-bone]').first(),
      ).toBeVisible();
    }
    return route.fulfill({ json: current });
  });
  await page.route("**/api" + url + "/policy/preview", (route) => {
    const proposal = zPolicyVersion.parse(route.request().postDataJSON());
    expect(proposal.rules.separation).toBe("independent");
    return route.fulfill({ json: [item.id] });
  });
  const state = await open(page, tree);
  const panel = page.getByRole("button", { name: "Product policy" });
  await page.getByRole("link", { name: "Product settings" }).click();
  await panel.click();
  await expect(page.getByLabel("Apply changes to")).toHaveValue("new");
  await page.getByLabel("Separation of duties").selectOption("independent");
  await page.getByLabel("Reason for change").fill("Require a second person");
  await page.getByLabel("Apply changes to").selectOption("unfinished");
  const preview = page.getByRole("button", { name: "Preview affected work" });
  await preview.click();
  await expect(page.getByRole("status").filter({ hasText: item.name })).toBeVisible();
  await expect(page.getByText("Policy saved.")).toHaveCount(0);
  await page.getByLabel("Technical review").selectOption("optional");
  await preview.click();
  await page.getByRole("button", { name: "Confirm policy change" }).click();
  await expect(page.getByText("Policy saved.")).toBeVisible();
  state.role = "editor";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Product settings", exact: true })).toBeVisible();
  await panel.click();
  await expect(page.getByLabel("Technical review")).toHaveValue("optional");
  await expect(page.getByLabel("Separation of duties")).toBeDisabled();
  await expect(page.getByLabel("Reason for change")).toHaveCount(0);
});

test("requires a planning estimate only for an unestimated addition", async ({ page }) => {
  const { tree, item, link } = plan();
  item.estimate_rule = "before_planning";
  tree.sprints = [{ id: crypto.randomUUID(), name: "Now", pbi_ids: [] }];
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: 0,
        parent: { stage: "draft", task_id: null, actions: [] },
        tasks: [],
        history: [],
      },
    }),
  );
  await page.route("**/api" + url + "/tree/pbis/" + item.id + "/estimate", (route) => {
    const edit = zEstimateEdit.parse(route.request().postDataJSON());
    expect(edit).toEqual({ expected_minutes: null, estimate_minutes: 35 });
    item.estimate_minutes = edit.estimate_minutes;
    return route.fulfill({ status: 204 });
  });
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  await open(page, tree);
  await click("Sprints");
  await click("Planning");
  const add = page.getByRole("button", { name: "Add Invoice to Now" });
  await expect(add).toBeDisabled();
  await expect(page.getByText("Open the PBI to add an estimate.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Cash to Now" })).toBeEnabled();
  await page.goto(url + link(first.id));
  await click("Edit estimate");
  await page.getByLabel("Estimate (minutes)").fill("35");
  await click("Save estimate");
  await expect(page.getByText("Estimate saved.")).toBeVisible();
  await expect(page.getByText(/planning · 35 min/)).toBeVisible();
  await click("Sprints");
  await click("Planning");
  await expect(add).toBeEnabled();
});

test("a confirmed move with a failed reload retries only the read", async ({ page }) => {
  const tree = backlog();
  let writes = 0;
  await open(page, tree, "?view=backlog" + epicLink);
  await expect(titles(page)).toHaveText(["Card", "Invoice"]);
  await page.route(backlogApi, (route) => {
    writes++;
    tree.pbis[0].priority = 1;
    tree.pbis[2].priority = 3;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api" + url + "/tree", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Move Card down" }).click();
  await expect(page.getByText("Saved, but the latest data couldn't be loaded.")).toBeVisible();
  await expect(page.getByText("Backlog priority updated.")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(titles(page)).toHaveText(["Invoice", "Card"]);
  expect(writes).toBe(1);
});

for (const appearance of ["icon", "background"]) {
  test("previews and rolls back a rejected " + appearance, async ({ page }) => {
    await open(page, plan().tree);
    await page.getByRole("link", { name: "Product settings" }).click();
    const icon = page.getByRole("button", { name: "star", exact: true });
    const background = page.getByRole("radio", { name: /dunes/i });
    await expect(icon).toBeVisible();
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let reads = 0;
    await page.route("**/api" + url + "/tree", async (route) => {
      if (route.request().method() === "GET") {
        reads++;
        return route.fallback();
      }
      await pending;
      return route.abort();
    });
    if (appearance === "icon") {
      await icon.click();
      await expect(icon).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.locator("[data-slot=product-banner] button svg path").first(),
      ).toHaveAttribute("d", (await icon.locator("svg path").last().getAttribute("d")) ?? "");
    } else {
      await page.getByText("Dunes", { exact: true }).click();
      await expect(background).toBeChecked();
      await expect(page.locator("[data-slot=product-banner] [data-artwork=dunes]")).toBeVisible();
    }
    await expect(page.getByText("Product tree updated.")).toHaveCount(0);
    finish();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(icon).toHaveAttribute("aria-pressed", "false");
    await expect(background).not.toBeChecked();
    await expect(page.locator("[data-slot=product-banner] [data-artwork=coast]")).toBeVisible();
    await expect.poll(() => reads).toBe(1);
  });
}

test("a rejected release preserves the form and current selection", async ({ page }) => {
  await open(page, plan().tree);
  await page.getByRole("button", { name: "New release", exact: true }).click();
  const name = page.getByLabel("New release name");
  await name.fill("New work");
  await page.route("**/api" + url + "/tree", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Create release" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(name).toHaveValue("New work");
  await expect(name).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: product.name })).toBeVisible();
});

test("switches drafts during a slow read and retries only the selected PBI", async ({ page }) => {
  const { tree, item, link } = plan();
  await open(page, tree);
  const gate = delaySave();
  const active = tree.pbis[0];
  let reads = 0;
  await page.route("**/api" + url + "/tree/pbis/*/specification", async (route) => {
    if (route.request().url().includes(item.id)) {
      await gate.promise;
      return route.fulfill({ json: { ...emptySpecification(), goal: "Previous goal" } });
    }
    expect(route.request().url()).toContain(active.id);
    if (++reads === 1) return route.abort();
    return route.fulfill({ json: { ...emptySpecification(), goal: "Selected goal" } });
  });
  const pending = page.waitForRequest((request) =>
    request.url().endsWith(item.id + "/specification"),
  );
  await page.goto(url + link(first.id));
  await pending;
  await page
    .getByRole("navigation", { name: "Product hierarchy" })
    .getByRole("button", { name: active.name, exact: true })
    .click();
  await page.getByRole("button", { name: "Retry draft" }).click();
  await expect(page.getByText("Selected goal")).toBeVisible();
  gate.resolve();
  await expect(page.getByText("Previous goal")).toHaveCount(0);
  expect(reads).toBe(2);
});

test("a reopened editor keeps the reviewed revision when a prior save finishes", async ({
  page,
}) => {
  const { draft } = await specificationFixture(page);
  const gate = delaySave();
  await page.route("**/tree/pbis/*/specification", async (route) => {
    if (route.request().method() === "PUT") await gate.promise;
    return route.fallback();
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Edit specification").click();
  await page.getByRole("textbox", { name: "Goal", exact: true }).fill("First save");
  const pending = page.waitForRequest(
    (r) => r.method() === "PUT" && r.url().endsWith("/specification"),
  );
  await button("Save specification").click();
  await pending;
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  await nav.getByRole("button", { name: "Card", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Card", level: 1 })).toBeVisible();
  await nav.getByRole("button", { name: "Invoice", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Invoice", level: 1 })).toBeVisible();
  await button("Edit specification").click();
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toBeDisabled();
  gate.resolve();
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "Goal", exact: true }).fill("Different goal");
  await button("Save specification").click();
  await expect(page.getByRole("alert")).toContainText("draft changed");
  expect(draft.goal).toBe("First save");
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveValue(
    "Different goal",
  );
});

test("an expired tree write runs a single access check without replay", async ({ page }) => {
  await open(page, plan().tree);
  await page.getByRole("link", { name: "Product settings" }).click();
  const star = page.getByRole("button", { name: "star", exact: true });
  await expect(star).toBeVisible();
  let checks = 0;
  let writes = 0;
  await page.route("**/api/auth/session", (route) => {
    checks++;
    return route.fallback();
  });
  await page.route("**/api" + url + "/tree", (route) => {
    if (route.request().method() === "GET") return route.fallback();
    writes++;
    return problem(route, 401, "authentication_required");
  });
  await page.context().clearCookies();
  await star.click();
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
  expect(checks).toBe(1);
  expect(writes).toBe(1);
});

test("explorer shows the active path and scrolls independently at the split breakpoint", async ({
  page,
}) => {
  const { tree, item, link } = plan();
  tree.background = "mountains";
  tree.tasks = [{ id: crypto.randomUUID(), name: "Collect information", pbi_id: item.id }];
  tree.epics.push(
    ...Array.from({ length: 25 }, (_, index) => ({
      id: crypto.randomUUID(),
      name: "Long epic " + index + "x".repeat(90),
      release_ids: [first.id],
    })),
  );
  await page.setViewportSize({ width: 740, height: 640 });
  await open(page, tree, link(first.id));
  const aside = page
    .getByRole("complementary")
    .filter({ has: page.getByRole("navigation", { name: "Product hierarchy" }) });
  const nav = aside.getByRole("navigation");
  const content = page.getByRole("region", { name: "Product content" });
  const slider = page.getByRole("slider", { name: "Explorer width" });
  await expect(slider).toBeVisible();
  await expect(nav.locator("[data-artwork=mountains]")).toBeVisible();
  const active = nav.getByRole("button", { name: item.name, exact: true });
  await expect(active).toHaveAttribute("aria-current", "true");
  await expect(active).toHaveCSS("background-color", "rgb(214, 238, 227)");
  await expect(nav.getByRole("button", { name: "Collect information", exact: true })).toBeVisible();
  const banner = nav.getByRole("button", { name: /^Switch product, Meal Picker/ });
  await banner.press("Tab");
  const twist = nav.getByRole("button", { name: "Collapse Meal Picker" });
  await expect(twist).toBeFocused();
  await expect(twist).toHaveCSS("outline-color", "rgb(255, 255, 255)");
  await expect(twist).toHaveCSS("outline-width", "2px");
  const offset = () => content.evaluate((el) => el.scrollTop);
  const previous = await offset();
  await nav
    .getByText(/^Long epic 24/)
    .first()
    .scrollIntoViewIfNeeded();
  expect(await aside.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await offset()).toBe(previous);
  expect(await aside.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 739, height: 640 });
  await expect(slider).toBeHidden();
  await expect(nav).toBeHidden();
  await page.getByRole("button", { name: "Explorer", exact: true }).click();
  await expect(active).toHaveAttribute("aria-current", "true");
  const bottom = await aside.evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await content.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
    bottom,
  );
});

test("renders every stored product icon and background on reload", async ({ page }) => {
  const { tree } = plan();
  await open(page, tree);
  const banner = page.locator("[data-slot=product-banner]");
  await expect(banner).toBeVisible();
  for (const [index, icon] of zProductIcon.options.entries()) {
    tree.icon = icon;
    tree.background = zCardBackground.options[index % zCardBackground.options.length];
    await page.reload();
    await expect(banner.locator("[data-icon]").first()).toHaveAttribute("data-icon", icon);
    const art = banner.locator("[data-artwork]");
    if (tree.background === "blank") await expect(art).toHaveCount(0);
    else {
      await expect(art).toHaveAttribute("data-artwork", tree.background);
      await expect(art).toHaveAttribute("alt", "");
      await art.evaluate((image: HTMLImageElement) => image.decode());
    }
  }
});

test("the sprint board shares confirmed progress with details and groups tasks under the PBI", async ({
  page,
}) => {
  const tree = sprintTree();
  const [direct, split] = tree.pbis;
  const task = { id: crypto.randomUUID(), pbi_id: split.id, name: "Check address" };
  tree.tasks = [task];
  tree.blockers = [
    {
      id: crypto.randomUUID(),
      actor_id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      task_id: task.id,
      text: "Missing address",
      resolution: null,
      resolved_at: null,
      resolved_by: null,
    },
  ];
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [direct.id, split.id] }];
  let writes = 0;
  await page.route("**/tree/pbis/" + direct.id + "/execution", async (route) => {
    if (route.request().method() === "POST") {
      writes++;
      if (writes === 1) return problem(route, 409, "execution_changed");
      expect(route.request().postDataJSON()).toMatchObject({
        version: 0,
        spec_revision: 0,
        task_id: null,
        action: "ready",
      });
      direct.stage = "ready";
    }
    return route.fulfill({
      json: {
        version: direct.stage ? 1 : 0,
        spec_revision: 0,
        parent: {
          stage: direct.stage ?? "draft",
          task_id: null,
          actions: direct.stage ? ["start"] : ["ready"],
        },
        tasks: [],
        history: [],
      },
    });
  });
  await open(page, tree);
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Board" }).click();
  const board = page.getByRole("region", { name: "Sprint work" });
  await expect(board.getByText("2 work items")).toBeVisible();
  await board.getByRole("button", { name: split.name, exact: true }).click();
  await expect(board.getByText(task.name)).toBeVisible();
  await expect(board.getByRole("heading", { name: split.name, exact: true })).toBeVisible();
  const card = board.getByRole("article", { name: direct.name, exact: true });
  await expect(board.getByRole("article", { name: split.name, exact: true })).toContainText(
    "Missing address",
  );
  await expect(card).not.toContainText("Missing address");
  const next = card.getByRole("button", { name: /^(Next action|Mark ready) for Card$/ });
  await next.focus();
  await expect(next).toHaveText("Mark ready");
  await next.press("Enter");
  await board.getByRole("button", { name: "Mark ready" }).press("Enter");
  const confirm = board.getByRole("button", { name: "Confirm · Mark ready" });
  await confirm.click();
  await expect(board.getByText(/Could not update work/)).toBeVisible();
  expect(writes).toBe(1);
  await confirm.click();
  await expect(board.getByRole("button", { name: "Start work" })).toBeVisible();
  await page.goto(url + "#" + first.id + "/pbi/" + direct.id);
  await expect(page.getByText("Ready PBI", { exact: true })).toBeVisible();
  expect(writes).toBe(2);
});

test("reopening a required task updates the parent and removing it from the sprint preserves the task", async ({
  page,
}) => {
  const tree = sprintTree();
  const item = tree.pbis[0];
  item.stage = "implemented";
  const task = {
    id: crypto.randomUUID(),
    name: "Check payment",
    pbi_id: item.id,
    stage: "completed",
  } satisfies NonNullable<TreeSnapshot["tasks"]>[number];
  tree.tasks = [task];
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] };
  tree.sprints = [sprint];
  await page.route("**/tree/pbis/" + item.id + "/execution", async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({
        version: 4,
        spec_revision: 1,
        task_id: task.id,
        action: "reopen",
        reason: "Missing example",
      });
      item.stage = "in_progress";
      tree.tasks = [{ ...task, stage: "in_progress" }];
    }
    const reopened = item.stage === "in_progress";
    return route.fulfill({
      json: {
        version: reopened ? 5 : 4,
        spec_revision: 1,
        parent: { stage: item.stage, task_id: null, actions: [] },
        tasks: [
          {
            task_id: task.id,
            stage: reopened ? "in_progress" : "completed",
            actions: reopened ? ["submit"] : ["reopen"],
          },
        ],
        history: [],
      },
    });
  });
  await page.route("**/tree/pbis/" + item.id + "/sprint", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ sprint_id: sprint.id, included: false });
    sprint.pbi_ids = [];
    return route.fulfill({ status: 204 });
  });
  await open(page, tree);
  const click = async (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Sprints");
  await click("Board");
  await click(item.name);
  await click("Actions and history");
  await click("Reopen");
  await page.getByLabel("Reason").fill("Missing example");
  await click("Confirm · Reopen");
  const board = page.getByRole("region", { name: "Sprint work" });
  await expect(board.getByText("Implemented", { exact: true })).toHaveCount(0);
  await expect(board.getByRole("button", { name: "Submit for review" })).toBeVisible();
  await click("Planning");
  page.once("dialog", (dialog) => dialog.accept());
  await click("Remove Card from Delivery");
  await click("Board");
  await expect(board.getByText("0 work items")).toBeVisible();
  await expect(board.getByText("No sprint work in this selection.")).toBeVisible();
  await expect(board.getByText(task.name)).toHaveCount(0);
  await page.goto(url + "#" + first.id + "/pbi/" + item.id);
  await expect(page.getByText("In progress PBI", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Check payment/ }).first()).toBeVisible();
});

test("selected branch progress counts PBIs once and discloses missing estimates", async ({
  page,
}) => {
  const tree = backlog();
  tree.pbis[0].stage = "implemented";
  tree.pbis[0].estimate_minutes = 60;
  tree.pbis[1].stage = "done";
  tree.pbis[1].estimate_minutes = 30;
  tree.tasks = ["First", "Second"].map((name) => ({
    id: crypto.randomUUID(),
    name,
    pbi_id: tree.pbis[0].id,
    stage: "completed",
  }));
  await open(page, tree);
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await page.getByRole("button", { name: "Progress", exact: true }).click();
  const panel = page.getByRole("region", { name: "Lifecycle distribution" });
  await expect(panel.getByText("Implemented · 1 / 3 PBIs")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(panel.getByText("Done · 1 / 4 PBIs")).toBeVisible();
  await panel.getByRole("button", { name: "Estimated effort" }).press("Enter");
  await expect(panel.getByText("Implemented · 60 / 90 min")).toBeVisible();
  await expect(panel.getByText(/2 of 4 PBIs estimated/)).toBeVisible();
  await page.getByLabel("Group tree").selectOption("release");
  await page.getByRole("button", { name: "Expand " + first.name }).click();
  await page.getByRole("button", { name: "Expand Ordering" }).click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await expect(panel.getByText("Implemented · 60 / 60 min")).toBeVisible();
  await expect(panel.getByText(/1 of 2 PBIs estimated/)).toBeVisible();
  await expect(panel.getByText(/Done ·/)).toHaveCount(0);
});

test("mobile explorer starts folded and restores keyboard focus on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await open(page, backlog(), "?view=backlog");
  const toggle = page.getByRole("button", { name: "Explorer", exact: true });
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  const products = page.getByRole("link", { name: "All products" });
  await expect(crumbs).toBeVisible();
  await expect(products).toBeVisible();
  expect(await products.evaluate((el) => el.getBoundingClientRect().top)).toEqual(
    await toggle.evaluate((el) => el.getBoundingClientRect().top),
  );
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(nav).toBeHidden();
  await toggle.press("Enter");
  await expect(page.getByLabel("Group tree")).toHaveValue("product");
  await nav.getByRole("button", { name: "Expand Ordering" }).press("Escape");
  await expect(toggle).toBeFocused();
  await expect(nav).toBeHidden();
  await toggle.press("Space");
  await nav.getByRole("button", { name: "Ordering", exact: true }).press("Enter");
  await expect(crumbs).toHaveText("Ordering");
  await expect(nav).toBeHidden();
  await expect(titles(page)).toHaveText(["Refund", "Card", "Invoice"]);
});

test("widen sprint scope without losing the board or planning mode", async ({ page }) => {
  const tree = sprintTree();
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [tree.pbis[1].id] };
  tree.sprints = [sprint];
  await open(page, tree, "?view=sprint&sprint=" + sprint.id + epicLink);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Board").click();
  await expect(page.getByText("1 sprint PBI outside this selection.")).toBeVisible();
  await button("Clear branch Ordering").click();
  await expect(page.getByRole("region", { name: "Sprint work" })).toContainText("0 work items");
  await button("Clear release " + first.name).click();
  await expect(page.getByRole("region", { name: "Sprint work" })).toContainText("Address");
  await button("Planning").click();
  await button("Ordering").click();
  await button("Clear branch Ordering").click();
  await expect(button("Planning")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Remove Address from Delivery")).toBeVisible();
});

test("browsing groups keeps an empty shared feature scoped until explicitly widened", async ({
  page,
}) => {
  const hash = "#" + second.id + "/feature/" + checkout.id;
  await open(page, backlog(), "?view=backlog" + hash);
  await page.getByLabel("Group tree").selectOption("product");
  await expect(page.getByText("No PBIs in this selection.")).toBeVisible();
  await expect(page).toHaveURL(url + "?view=backlog" + hash);
  await page.getByRole("button", { name: "Clear release " + second.name }).press("Enter");
  await expect(titles(page)).toHaveText(["Refund", "Card", "Invoice"]);
  await expect(page.getByRole("button", { name: "Clear branch Checkout" })).toBeVisible();
  await page.goBack();
  await expect(page.getByText("No PBIs in this selection.")).toBeVisible();
  await page.goto(url + "?view=backlog#product/feature/missing");
  await expect(page.getByText(/That path is unavailable/)).toBeVisible();
  await expect(titles(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show whole product" }).click();
  await expect(titles(page)).toHaveCount(4);
});

test("inspector isolates delayed specifications, retries locally and shows linked work", async ({
  page,
}) => {
  const tree = backlog();
  const [card, , invoice] = tree.pbis;
  const criterion = { id: crypto.randomUUID(), text: "Check inventory" };
  const task = {
    id: crypto.randomUUID(),
    name: "Count orders",
    change: "",
    limits: "",
    criterion_ids: [criterion.id],
  };
  const draft = {
    ...emptySpecification(),
    goal: "Prevent overselling",
    rules: "Reserve stock",
    criteria: [criterion],
    tasks: [task],
  };
  tree.tasks = [{ id: task.id, name: task.name, pbi_id: invoice.id, stage: "in_progress" }];
  const state = await open(page, tree, "?view=backlog");
  const pending = delaySave();
  await page.route("**/pbis/" + card.id + "/specification", async (route) => {
    await pending.promise;
    await route.fulfill({ json: { ...draft, goal: "Card goal" } });
  });
  const endpoint = "**/pbis/" + invoice.id + "/specification";
  await page.route(endpoint, (route) => route.fulfill({ json: draft }));
  await page.route(endpoint, (route) => route.abort(), { times: 1 });
  const panel = page.getByRole("dialog");
  const requested = page.waitForRequest("**/pbis/" + card.id + "/specification", { timeout: 5000 });
  await titles(page).getByRole("button", { name: "Card" }).click();
  await requested;
  await titles(page).getByRole("button", { name: "Invoice" }).click();
  await panel.getByRole("button", { name: "Retry specification" }).click();
  await expect(panel).toContainText("Prevent overselling");
  pending.resolve();
  await expect(panel).toContainText("Check inventory");
  await expect(panel.getByText("0 of 1 complete", { exact: true })).toBeVisible();
  await expect(panel).toContainText("Count orders");
  const row = panel.getByRole("listitem").filter({ hasText: "Count orders" });
  await expect(row).toContainText("AC1");
  await expect(row).toContainText(/T-[A-F0-9]{5}/);
  await expect(row).toContainText("In progress");
  await row.getByRole("button", { name: "Actions for Count orders" }).click();
  await expect(panel.getByRole("button", { name: "Open task" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toContainText("Reserve stock");
  await expect(panel).toContainText("No sprint");
  await expect(panel).not.toContainText("Card goal");
  await titles(page).getByRole("button", { name: "Refund" }).click();
  await expect(panel).toContainText("No goal yet");
  await expect(panel).not.toContainText("Prevent overselling");
  state.role = "viewer";
  await page.reload();
  await titles(page).getByRole("button", { name: "Invoice" }).click();
  await expect(panel).toContainText("Prevent overselling");
  await expect(panel.getByRole("button", { name: /Edit/ })).toHaveCount(0);
});

test("full item leads with the reviewed goal, followed by task links and mobile planning", async ({
  page,
}) => {
  const { tree, item, link } = plan();
  const task = {
    id: crypto.randomUUID(),
    name: "Count orders",
    change: "Count only confirmed orders",
    limits: "",
    criterion_ids: [],
  };
  tree.tasks = [{ id: task.id, pbi_id: item.id, name: task.name }];
  tree.sprints = [{ id: crypto.randomUUID(), name: "Next delivery", pbi_ids: [item.id] }];
  const draft = {
    ...emptySpecification(),
    goal: "Prevent overselling",
    scope: "Only fulfilled orders",
    tasks: [task],
  };
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, tree, link(first.id), draft);
  const content = page.getByRole("region", { name: "Product content" });
  const goal = content.getByText(draft.goal);
  await expect(goal).toBeInViewport();
  const properties = content.getByRole("region", { name: "Planning and history" });
  await expect(properties).toContainText("Next delivery");
  const taskLink = content.getByRole("button", { name: "Count orders", exact: true });
  expect(await taskLink.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    await properties.evaluate((el) => el.getBoundingClientRect().top),
  );
  await taskLink.click();
  await expect(page.getByRole("heading", { level: 1, name: task.name })).toBeFocused();
  await expect(page.getByText(task.change)).toBeVisible();
});

test("Overview starts with an epic without a release and keeps settings separate", async ({
  page,
}) => {
  const tree: TreeSnapshot = {
    icon: "box",
    background: "blank",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  };
  const state = await open(page, tree, "#product");
  await page.getByText("Progress details", { exact: true }).click();
  await expect(page.getByText("0 epics · 0 features · 0 PBIs")).toBeVisible();
  await expect(page.getByRole("button", { name: "chef" })).toHaveCount(0);
  await page.getByRole("button", { name: "New epic", exact: true }).click();
  await page.getByLabel("New epic name").fill("Ordering");
  await page.getByRole("button", { name: "Create epic" }).click();
  await page.getByRole("button", { name: "Open epic" }).click();
  await page.getByRole("button", { name: "New feature", exact: true }).click();
  await expect(page.getByLabel("New feature name")).toBeFocused();
  await page.keyboard.press("Escape");
  expect(tree.epics[0].release_ids).toEqual([]);
  expect(tree.releases).toHaveLength(0);
  state.role = "viewer";
  await page.goto(url + "#product");
  await page.reload();
  await page.getByText("Progress details", { exact: true }).click();
  await expect(page.getByText("1 epic · 0 features · 0 PBIs")).toBeVisible();
  await page.getByRole("link", { name: "Product settings" }).click();
  await expect(page.getByRole("button", { name: "Product policy" })).toBeVisible();
  await expect(page.getByLabel("New epic name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "chef" })).toHaveCount(0);
});

test("Overview counts shared features once and scopes missing estimates", async ({ page }) => {
  const { tree, item } = plan();
  item.release_id = null;
  tree.pbis[1].release_id = second.id;
  tree.pbis[0].estimate_minutes = 30;
  await open(page, tree, "#releases");
  await page.getByText("Progress details", { exact: true }).click();
  await expect(page.getByText("1 epic · 1 feature · 3 PBIs")).toBeVisible();
  const map = page.getByRole("region", { name: "Outcomes" });
  await expect(map.getByRole("heading", { name: "Ordering · 3" })).toHaveCount(1);
  await expect(map.getByText("Checkout")).toHaveCount(0);
  const explorer = page.getByRole("navigation", { name: "Product hierarchy" });
  await page.getByLabel("Group tree").selectOption("product");
  await explorer.getByRole("button", { name: "Expand Ordering" }).click();
  await explorer.getByRole("button", { name: "Actions for Checkout" }).click();
  await page.getByRole("button", { name: "Add PBI", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Feature" })).toHaveValue(
    checkout.id,
  );
  await page.keyboard.press("Escape");
  await page.getByLabel("Group tree").selectOption("release");
  await page.getByRole("button", { name: "Estimated effort" }).click();
  await expect(page.getByText(/1 of 3 PBIs estimated · 2 missing/)).toBeVisible();
  await page
    .getByRole("navigation", { name: "Product hierarchy" })
    .getByRole("button", { name: "Unscheduled", exact: true })
    .click();
  await expect(page.getByText(/0 of 1 PBIs estimated · 1 missing/)).toBeVisible();
  await expect(page.getByText("No estimated effort available.")).toBeVisible();
});

test("header guides an empty backlog through real parents to a PBI and optional task", async ({
  page,
}) => {
  const tree: TreeSnapshot = {
    icon: "box",
    background: "blank",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  };
  const state = await open(page, tree, "?view=backlog#product");
  const menu = page.getByRole("button", { name: "Create work" });
  await menu.click();
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("New PBI").first().click();
  await expect(page.getByLabel("PBI title")).toBeFocused();
  await page.getByLabel("PBI title").fill("Prevent overselling");
  await expect(button("Create draft PBI")).toBeDisabled();
  await button("+ New feature").click();
  await page.getByLabel("New feature name").fill("Checkout");
  await button("+ New epic").click();
  await page.getByLabel("New epic name").fill("Ordering");
  await button("Create epic").click();
  await expect(page.getByLabel("New feature name")).toHaveValue("Checkout");
  await button("Create feature").click();
  await expect(page.getByLabel("PBI title")).toHaveValue("Prevent overselling");
  await expect(
    dialog.getByRole("combobox", { name: "Feature" }).locator("option:checked"),
  ).toContainText("Ordering / Checkout");
  await button("Create draft PBI").dblclick();
  await expect(dialog).toContainText("Created Prevent overselling");
  await expect(page).toHaveURL(url + "?view=backlog#product");
  await button("Open PBI").click();
  await expect(page.getByRole("heading", { name: "Prevent overselling", level: 1 })).toBeVisible();
  expect(tree.pbis).toHaveLength(1);
  expect(tree.pbis[0]).toMatchObject({ feature_id: tree.features[0].id, release_id: null });
  expect(tree.releases).toHaveLength(0);
  await menu.click();
  await page.getByRole("button", { name: "Continue to Task" }).click();
  await expect(page.getByRole("button", { name: "Add task" })).toBeFocused();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Prevent overselling", level: 1 })).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test("backlog filters keep product rank, hidden slots and planning dimensions separate", async ({
  page,
}) => {
  const tree = backlog();
  tree.pbis[2].stage = "done";
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery week", pbi_ids: [tree.pbis[0].id] }];
  await page.setViewportSize({ width: 375, height: 760 });
  await open(page, tree, "?view=backlog#product");
  await expect(titles(page).first()).toBeInViewport();
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await expect(list).toContainText("Delivery week");
  await expect(list).toContainText("No release");
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  await expect(titles(page)).toHaveText(["Refund", "Card", "Address"]);
  await search.fill("CHECKOUT");
  await expect(titles(page)).toHaveText(["Refund", "Card"]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(titles(page)).toHaveText(["Refund", "Card", "Invoice"]);
  await expect(list.getByRole("listitem").last()).toContainText("Product rank 4");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("button", { name: "No sprint", exact: true }).click();
  await expect(titles(page)).toHaveText(["Refund"]);
  await search.fill("address");
  await expect(titles(page)).toHaveText(["Address"]);
  await expect(list).toContainText(first.name);
  await search.fill("absent");
  await expect(page.getByText("No PBIs match these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(titles(page)).toHaveText(["Refund", "Card", "Address"]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(titles(page)).toHaveCount(4);
});

test("plan in the backlog inspector, keep filtered feedback and confirm removal", async ({
  page,
}) => {
  const { tree, item, api } = plan();
  const priority = item.priority;
  item.estimate_rule = "before_planning";
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: new Array<string>() };
  tree.sprints = [sprint];
  const path = "**/api" + url + "/tree/pbis/" + item.id;
  await page.route(api, (route) => {
    const body = zReleaseAssignment.parse(route.request().postDataJSON());
    expect(body.expected_release_id).toBe(first.id);
    item.release_id = body.release_id;
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/estimate", (route) => {
    const edit = zEstimateEdit.parse(route.request().postDataJSON());
    expect(edit).toEqual({ expected_minutes: null, estimate_minutes: 45 });
    item.estimate_minutes = edit.estimate_minutes;
    return route.fulfill({ status: 204 });
  });
  let writes = 0;
  await page.route(path + "/sprint", (route) => {
    const body = zSprintAssignment.parse(route.request().postDataJSON());
    expect(body.sprint_id).toBe(sprint.id);
    sprint.pbi_ids = body.included ? [item.id] : [];
    writes++;
    return route.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=backlog#product");
  await page.getByRole("searchbox").fill(item.name);
  await page.getByRole("button", { name: "No sprint", exact: true }).click();
  const row = titles(page).getByRole("button", { name: item.name, exact: true });
  await row.click();
  const panel = page.getByRole("dialog", { name: item.name });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  await panel.getByText("Edit planning").click();
  const picker = panel.getByRole("combobox", { name: "Plan in sprint" });
  await expect(picker).toBeDisabled();
  await panel.getByRole("combobox", { name: "Move to" }).selectOption(second.id);
  await button("Save assignment").click();
  await expect(page.getByText("Release assignment saved.")).toBeVisible();
  await button("Edit estimate").click();
  await panel.getByLabel("Estimate (minutes)").fill("45");
  await button("Save estimate").click();
  await expect(picker).toBeEnabled();
  await picker.selectOption(sprint.id);
  await button("Add to sprint").click();
  await expect(panel).toContainText("Outside current filters");
  await expect(row).toHaveCount(0);
  await expect(picker).toHaveCount(0);
  const remove = button("Remove from Delivery");
  await expect(remove).toBeEnabled();
  page.once("dialog", (dialog) => dialog.dismiss());
  await remove.click();
  expect(writes).toBe(1);
  page.once("dialog", (dialog) => dialog.accept());
  await remove.click();
  await expect(row).toBeVisible();
  await expect(picker).toBeEnabled();
  expect(writes).toBe(2);
  expect(item).toMatchObject({ priority, estimate_minutes: 45, release_id: second.id });
  await button("Open full PBI").click();
  await expect(page.getByRole("button", { name: "Edit estimate" })).toContainText("45 min");
  await expect(page.getByRole("combobox", { name: "Move to" })).toHaveValue(second.id);
});

test("inspector handles a conflicting sprint without replay or transfer", async ({ page }) => {
  const { tree, item } = plan();
  tree.sprints = ["First", "Second"].map((name) => ({
    name,
    id: crypto.randomUUID(),
    pbi_ids: [],
  }));
  const [firstPlan, secondPlan] = tree.sprints;
  let writes = 0;
  await page.route("**/tree/pbis/*/sprint", (route) => {
    writes++;
    secondPlan.pbi_ids.push(item.id);
    return problem(route, 409, "sprint_conflict");
  });
  await open(page, tree, "?view=backlog#product");
  await titles(page).getByRole("button", { name: item.name, exact: true }).click();
  const panel = page.getByRole("dialog", { name: item.name });
  await panel.getByText("Edit planning").click();
  await panel.getByRole("combobox", { name: "Plan in sprint" }).selectOption(firstPlan.id);
  await panel.getByRole("button", { name: "Add to sprint" }).click();
  await expect(panel.getByRole("alert")).toContainText("another sprint");
  await expect(panel.getByRole("button", { name: "Remove from Second" })).toBeEnabled();
  await expect(panel.getByRole("combobox", { name: "Plan in sprint" })).toHaveCount(0);
  expect(writes).toBe(1);
});

test("inline estimates cancel locally, retry once and stay visible on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const { tree, item } = plan();
  item.estimate_minutes = 15;
  let writes = 0;
  const delayed = delaySave();
  await page.route("**/tree/pbis/*/estimate", async (route) => {
    expect(zEstimateEdit.parse(route.request().postDataJSON())).toEqual({
      expected_minutes: 15,
      estimate_minutes: 45,
    });
    if (++writes === 1) return problem(route, 500, "unexpected");
    await delayed.promise;
    item.estimate_minutes = 45;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: 0,
        parent: { stage: "draft", task_id: null, actions: [] },
        tasks: [],
        history: [],
      },
    }),
  );
  const state = await open(page, tree, "?view=backlog#product");
  const inspect = () => titles(page).getByRole("button", { name: item.name, exact: true }).click();
  await inspect();
  const panel = page.getByRole("dialog", { name: item.name });
  const edit = panel.getByRole("button", { name: "Edit estimate" });
  const minutes = panel.getByLabel("Estimate (minutes)");
  const save = panel.getByRole("button", { name: "Save estimate" });
  await edit.click();
  await expect(minutes).toBeFocused();
  await minutes.fill("0");
  await save.click();
  await expect(minutes).toBeFocused();
  await minutes.press("Escape");
  await expect(edit).toBeFocused();
  expect(writes).toBe(0);
  await edit.press("Enter");
  await expect(minutes).toHaveValue("15");
  await minutes.fill("45");
  await save.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(minutes).toHaveValue("45");
  await save.click();
  await expect(save).toBeDisabled();
  await expect(save).toHaveAttribute("aria-busy", "true");
  delayed.resolve();
  await expect(edit).toBeFocused();
  await expect(panel.getByText("Estimate saved.")).toBeVisible();
  await expect(edit).toContainText("45 min");
  expect(writes).toBe(2);
  await page.reload();
  await inspect();
  await expect(edit).toContainText("45 min");
  state.role = "viewer";
  await page.reload();
  await inspect();
  await expect(panel).toContainText("45 min");
  await expect(edit).toHaveCount(0);
});

test("inspector keeps stale estimate feedback alongside the refreshed value", async ({ page }) => {
  const { tree, item } = plan();
  let writes = 0;
  await page.route("**/tree/pbis/*/estimate", (route) => {
    writes++;
    item.estimate_minutes = 75;
    return problem(route, 409, "estimate_changed");
  });
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) => route.abort());
  await open(page, tree, "?view=backlog#product");
  await titles(page).getByRole("button", { name: item.name, exact: true }).click();
  const panel = page.getByRole("dialog", { name: item.name });
  await panel.getByText("Edit planning").click();
  await panel.getByRole("button", { name: "Edit estimate" }).click();
  const minutes = panel.getByLabel("Estimate (minutes)");
  await minutes.fill("60");
  await panel.getByRole("button", { name: "Save estimate" }).click();
  await expect(minutes).toHaveValue("60");
  await expect(panel.getByText("Current estimate · 75 min")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Replace current estimate" })).toBeEnabled();
  await expect(panel.getByRole("alert")).toContainText("estimate changed");
  expect(writes).toBe(1);
});

test("Releases preserves shared scope and includes existing empty branches", async ({ page }) => {
  const { tree, item } = plan();
  tree.epics = structuredClone(tree.epics);
  tree.features = structuredClone(tree.features);
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] }];
  await open(page, tree, "?view=backlog#product");
  await page.getByRole("button", { name: "Releases", exact: true }).click();
  const card = page.getByRole("region", { name: first.name, exact: true });
  await expect(card).toContainText("Delivery · 1");
  await expect(card).toContainText("0 of 3 done");
  await expect(page.getByRole("region", { name: second.name, exact: true })).toContainText(
    "0 of 0 done",
  );
  await card.getByRole("button", { name: "View scope" }).click();
  await expect(page.getByRole("list", { name: "Release PBIs" }).getByRole("heading")).toHaveCount(
    3,
  );
  await page.getByRole("button", { name: "All releases" }).click();
  await page.getByText("New release", { exact: true }).click();
  await page.getByLabel("New release name").fill("Autumn");
  await page.getByRole("button", { name: "Create release" }).click();
  await page.getByRole("button", { name: "Open release" }).click();
  await page.getByText("Add epic", { exact: true }).click();
  await page.getByLabel("Existing epic").selectOption(ordering.id);
  await page.getByRole("button", { name: "Include epic" }).click();
  await page.getByText("Add feature", { exact: true }).click();
  await page.getByLabel("Existing feature").selectOption(checkout.id);
  await page.getByRole("button", { name: "Include feature" }).click();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "AutumnOrderingCheckout",
  );
  await page.reload();
  await expect(page.getByText("No PBIs in this release scope.")).toBeVisible();
  await page.getByRole("button", { name: first.name + " · 3" }).click();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    first.name + "OrderingCheckout",
  );
  await page.goBack();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "AutumnOrderingCheckout",
  );
  expect(tree.features).toHaveLength(1);
});

test("Releases keeps a moved PBI visible for review without changing its sprint", async ({
  page,
}) => {
  const { tree, item, api } = plan();
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] }];
  let writes = 0;
  await page.route(api, (route) => {
    const body = zReleaseAssignment.parse(route.request().postDataJSON());
    expect(body.expected_release_id).toBe(item.release_id);
    if (++writes === 1) {
      item.release_id = second.id;
      return problem(route, 409, "assignment_changed");
    }
    item.release_id = body.release_id;
    return route.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=releases#" + first.id);
  await page
    .getByRole("list", { name: "Release PBIs" })
    .getByRole("button", { name: item.name, exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await panel.getByText("Edit planning").click();
  const picker = panel.getByRole("combobox", { name: "Move to" });
  const save = panel.getByRole("button", { name: "Save assignment" });
  await picker.selectOption("");
  await save.click();
  await expect(panel.getByRole("alert")).toContainText("planned release changed");
  await expect(picker).toHaveValue(second.id);
  await picker.selectOption("");
  await save.click();
  await expect(page.getByText("Release assignment saved.")).toBeVisible();
  await expect(panel).toContainText("Outside current filters");
  await panel.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("button", { name: "All releases" }).click();
  await expect(page.getByRole("region", { name: first.name, exact: true })).toContainText(
    "0 of 2 done",
  );
  const unscheduled = page.getByRole("region", { name: "Unscheduled", exact: true });
  await expect(unscheduled).toContainText("0 of 1 done");
  await expect(unscheduled).toContainText("Delivery · 1");
  expect(writes).toBe(2);
  expect(item.release_id).toBeNull();
  expect(tree.sprints[0].pbi_ids).toEqual([item.id]);
});

test("planning totals respect selection and cancelled membership retains mode and rank", async ({
  page,
}) => {
  const tree = sprintTree();
  tree.pbis[0].estimate_minutes = 45;
  const sprint = {
    name: "Mixed",
    id: crypto.randomUUID(),
    pbi_ids: [tree.pbis[0].id, tree.pbis[1].id],
  };
  tree.sprints = [sprint];
  const original = structuredClone(tree.pbis);
  let writes = 0;
  await page.route("**/tree/pbis/*/sprint", (route) => {
    writes++;
    return route.abort();
  });
  await open(page, tree, "?view=sprint&planning=true&sprint=" + sprint.id + "#product");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.getByText("In selection · 45 min estimated · 1 missing")).toBeVisible();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("Remove Card from Mixed");
    await dialog.dismiss();
  });
  await button("Remove Card from Mixed").click();
  await button("Backlog").click();
  await button("Sprints").click();
  await expect(button("Planning")).toHaveAttribute("aria-pressed", "true");
  await button("Ordering").click();
  await expect(page.getByText("1 sprint PBI outside this selection.")).toBeVisible();
  await expect(page.getByText("In selection · 45 min estimated · 0 missing")).toBeVisible();
  const full = page.getByRole("status", { name: "Sprint commitment" });
  await expect(full).toContainText("45 min planned · No capacity set");
  await expect(full).toContainText("1 missing estimate");
  await page.reload();
  await expect(button("Planning")).toHaveAttribute("aria-pressed", "true");
  expect(writes).toBe(0);
  expect(tree.pbis).toEqual(original);
});

test("planning transfers with one confirmed request and respects estimate policy", async ({
  page,
}) => {
  const tree = sprintTree();
  const [item, blocked] = tree.pbis;
  blocked.estimate_rule = "before_planning";
  item.estimate_minutes = 125;
  const original = structuredClone(tree.pbis);
  const source = { id: crypto.randomUUID(), name: "Earlier", pbi_ids: [item.id, blocked.id] };
  const destination = {
    id: crypto.randomUUID(),
    name: "Later",
    capacity_minutes: 100,
    pbi_ids: new Array<string>(),
  };
  tree.sprints = [source, destination];
  const writes: string[] = [];
  await page.route("**/tree/pbis/*/sprint**", (route) => {
    writes.push(route.request().method() + " " + new URL(route.request().url()).pathname);
    expect(zSprintTransfer.parse(route.request().postDataJSON())).toEqual({
      source_id: source.id,
      destination_id: destination.id,
    });
    source.pbi_ids = [blocked.id];
    destination.pbi_ids.push(item.id);
    return route.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=sprint&planning=true&sprint=" + destination.id + "#product");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Move " + blocked.name + " from Earlier to Later")).toBeDisabled();
  await expect(page.getByText("Add an estimate before moving.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Included · 0" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Product backlog · 4" })).toBeVisible();
  const budget = page.getByRole("status", { name: "Sprint commitment" });
  await expect(budget).toContainText("100 min remaining");
  const search = page.getByRole("searchbox", { name: "Find candidates" });
  await search.fill("Card");
  await expect(button("Move " + blocked.name + " from Earlier to Later")).toHaveCount(0);
  await search.clear();
  const move = button("Move Card from Earlier to Later");
  await expect(move).toHaveText("Move from Earlier");
  const confirm = page.getByRole("dialog", { name: "Move Card from Earlier to Later?" });
  await move.click();
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(move).toBeFocused();
  expect(writes).toEqual([]);
  await move.press("Enter");
  await confirm.getByRole("button", { name: "Move PBI" }).click();
  await expect(button("Remove Card from Later")).toBeEnabled();
  await expect(budget).toContainText("25 min over capacity");
  await expect(
    page
      .getByRole("list", { name: "Included", exact: true })
      .getByRole("button", { name: "Card", exact: true }),
  ).toBeFocused();
  await expect(page.getByRole("heading", { name: "Included · 1" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Product backlog · 3" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Included", exact: true })).toContainText("Card");
  expect(writes).toEqual(["PUT /api" + url + "/tree/pbis/" + item.id + "/sprint/transfer"]);
  expect(tree.pbis).toEqual(original);
});

test("inspector refreshes a stale transfer and requires fresh intent from the new source", async ({
  page,
}) => {
  const { tree, item } = plan();
  tree.sprints = ["First", "Second", "Third"].map((name) => ({
    name,
    id: crypto.randomUUID(),
    pbi_ids: new Array<string>(),
  }));
  const [source, target, other] = tree.sprints;
  source.pbi_ids.push(item.id);
  let writes = 0;
  await page.route("**/tree/pbis/*/sprint/transfer", (route) => {
    const body = zSprintTransfer.parse(route.request().postDataJSON());
    expect(body).toEqual({ source_id: writes ? other.id : source.id, destination_id: target.id });
    if (++writes === 1) {
      source.pbi_ids = [];
      other.pbi_ids.push(item.id);
      return problem(route, 409, "sprint_conflict");
    }
    other.pbi_ids = [];
    target.pbi_ids.push(item.id);
    return route.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=backlog#product");
  await titles(page).getByRole("button", { name: item.name, exact: true }).click();
  const panel = page.getByRole("dialog", { name: item.name });
  await panel.getByText("Edit planning").click();
  const picker = panel.getByLabel("Transfer to");
  async function submit(from: string) {
    await picker.selectOption(target.id);
    const label = "Move " + item.name + " from " + from + " to Second";
    await panel.getByRole("button", { name: label }).click();
    const confirm = page.getByRole("dialog", { name: label + "?", exact: true });
    await expect(confirm).toContainText("Release and backlog priority stay the same");
    await confirm.getByRole("button", { name: "Move PBI" }).click();
  }
  await submit("First");
  await expect(panel.getByRole("alert")).toContainText("Sprint membership changed");
  await expect(panel.getByRole("button", { name: "Remove from Third" })).toBeEnabled();
  await expect(picker).toHaveValue("");
  await expect(panel.getByRole("button", { name: "Move to sprint" })).toBeDisabled();
  expect(writes).toBe(1);
  await submit("Third");
  await expect(panel.getByRole("button", { name: "Remove from Second" })).toBeEnabled();
  expect(writes).toBe(2);
});

test("task lanes retain direct work, exact status and parent navigation for a restricted user", async ({
  page,
}) => {
  const tree = sprintTree();
  const [direct, parent] = tree.pbis;
  direct.stage = "ready";
  parent.stage = "in_progress";
  const review = {
    id: crypto.randomUUID(),
    name: "Verify stock",
    pbi_id: parent.id,
    stage: "in_review",
  } as const;
  const done = {
    id: crypto.randomUUID(),
    name: "Inspect receipt",
    pbi_id: parent.id,
    stage: "completed",
  } as const;
  const active = {
    ...review,
    id: crypto.randomUUID(),
    name: "Check pricing",
    stage: "in_progress",
  } as const;
  tree.tasks = [review, done, active];
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [direct.id, parent.id] };
  tree.sprints = [sprint];
  await page.route("**/tree/pbis/" + parent.id + "/execution", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({
      json: {
        version: 4,
        spec_revision: 1,
        parent: { stage: parent.stage, task_id: null, actions: [] },
        tasks: [review, done, active].map((task) => ({
          stage: task.stage,
          task_id: task.id,
          actions: [],
        })),
        history: [],
      },
    });
  });
  const state = await open(page, tree, "?view=sprint&board=true&sprint=" + sprint.id + "#product");
  state.role = "viewer";
  await page.reload();
  const board = page.getByRole("region", { name: "Sprint work" });
  const card = (name: string) => board.getByRole("article", { name, exact: true });
  await expect(board.getByText("2 work items")).toBeVisible();
  await expect(card(parent.name)).toContainText("In progress");
  await expect(card(parent.name)).toContainText("1/3");
  await card(parent.name).getByRole("button", { name: parent.name, exact: true }).click();
  await expect(card(parent.name)).toContainText(review.name);
  await board.getByRole("button", { name: "Show individual tasks", exact: true }).press("Enter");
  await expect(board.getByRole("article")).toHaveCount(4);
  await expect(board.getByText("1 of 3 tasks completed · 1 PBI without tasks")).toBeVisible();
  await expect(card(direct.name).getByText("PBI without tasks")).toBeVisible();
  await expect(board.getByRole("button", { name: /Next action/ })).toHaveCount(0);
  await expect(card(review.name)).toContainText("In review");
  await expect(card(done.name)).toContainText("Completed");
  await expect(
    card(done.name).getByRole("link", { name: "Open task " + done.name }),
  ).toHaveAttribute("href", new RegExp("#product/task/" + done.id + "$"));
  await expect(board.getByRole("heading", { level: 3 })).toHaveText([
    /To do.*1/,
    /In progress.*1/,
    /In review.*1/,
    /Done.*1/,
  ]);
  await card(review.name).getByRole("button", { name: review.name, exact: true }).click();
  await expect(card(review.name)).toContainText("No action available");
  await expect(
    board.getByRole("button", { name: /Confirm implementation|Reopen|Approve/ }),
  ).toHaveCount(0);
  await expect(board.getByText("Approved for release")).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 820 });
  await expect.poll(() => board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await card(done.name)
    .getByRole("link", { name: "PBI · " + parent.name })
    .click();
  await expect(page.getByText("In progress PBI", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(board).toBeVisible();
  await expect(page.getByLabel("Selected sprint")).toHaveValue(sprint.id);
  await page.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("button", { name: parent.name, exact: true }).last().click();
  await expect(page.getByRole("dialog", { name: parent.name })).toContainText("In progress");
});

test("task submission moves lanes only after confirmation and still needs independent review", async ({
  page,
}) => {
  const tree = sprintTree();
  const item = tree.pbis[0];
  item.stage = "in_progress";
  const task: NonNullable<TreeSnapshot["tasks"]>[number] = {
    id: crypto.randomUUID(),
    name: "Check receipts",
    pbi_id: item.id,
    stage: "in_progress",
  };
  tree.tasks = [task];
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] }];
  const evidence = "Audit notes revision 7";
  let writes = 0;
  const gate = delaySave();
  await page.route("**/tree/pbis/" + item.id + "/execution", async (route) => {
    if (route.request().method() === "POST") {
      writes++;
      expect(route.request().postDataJSON()).toEqual({
        task_id: task.id,
        spec_revision: 2,
        version: 3,
        action: "submit_non_code",
        reason: evidence,
      });
      await gate.promise;
      task.stage = "in_review";
      item.stage = "in_review";
    }
    const submitted = task.stage === "in_review";
    return route.fulfill({
      json: {
        version: submitted ? 4 : 3,
        spec_revision: 2,
        parent: { stage: item.stage, task_id: null, actions: [] },
        tasks: [
          {
            task_id: task.id,
            stage: task.stage,
            actions: submitted ? ["reopen"] : ["submit_non_code"],
          },
        ],
        history: submitted
          ? [
              {
                version: 4,
                task_id: task.id,
                action: "submit_non_code",
                actor_id: crypto.randomUUID(),
                occurred_at: new Date().toISOString(),
                previous: "in_progress",
                result: "in_review",
                parent_before: "in_progress",
                parent_after: "in_review",
                reason: evidence,
                spec_revision: 2,
                policy_revision: 0,
              },
            ]
          : [],
      },
    });
  });
  await open(page, tree, "?view=sprint&board=true#product");
  const board = page.getByRole("region", { name: "Sprint work" });
  const button = (name: string) => board.getByRole("button", { name, exact: true });
  await button("Show individual tasks").click();
  await button(task.name).click();
  await button("Submit non-code evidence").click();
  const confirm = button("Confirm · Submit non-code evidence");
  await expect(confirm).toBeDisabled();
  await board.getByLabel("Non-code deliverable, revision and evidence").fill(evidence);
  await confirm.press("Enter");
  await expect.poll(() => writes).toBe(1);
  await expect(board.getByRole("heading", { name: /In progress.*1/ })).toBeVisible();
  gate.resolve();
  await expect(board.getByRole("heading", { name: /In review.*1/ })).toBeVisible();
  await expect(board.getByText("Evidence · " + evidence)).toBeVisible();
  await expect(button("Reopen")).toBeEnabled();
  await expect(button("Confirm implementation")).toHaveCount(0);
  await button("Group by PBI").click();
  await expect(button(item.name)).toHaveAttribute("aria-expanded", "true");
  await expect(board.getByText("Evidence · " + evidence)).toBeVisible();
  await button("Show individual tasks").click();
  await expect(button(task.name)).toHaveAttribute("aria-expanded", "true");
  await button("Group by PBI").click();
  await expect(board.getByRole("article", { name: item.name })).toContainText("In review");
  expect(writes).toBe(1);
});

test("the product backlog confirms inline release and sprint choices and recovers from a competing move", async ({
  page,
}) => {
  const tree = sprintTree();
  const [item, blocked] = tree.pbis;
  blocked.estimate_rule = "before_planning";
  const original = tree.pbis.map((p) => [p.id, p.priority]);
  const [a, b, c] = ["First", "Second", "Third"].map((name) => ({
    name,
    id: crypto.randomUUID(),
    pbi_ids: new Array<string>(),
  }));
  tree.sprints = [a, b, c];
  a.pbi_ids = [item.id];
  const writes: string[] = [];
  const path = "**/tree/pbis/" + item.id;
  await page.route(path + "/release", (route) => {
    expect(zReleaseAssignment.parse(route.request().postDataJSON())).toEqual({
      expected_release_id: first.id,
      release_id: second.id,
    });
    item.release_id = second.id;
    writes.push("release");
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/sprint/transfer", (route) => {
    const change = zSprintTransfer.parse(route.request().postDataJSON());
    expect(change.destination_id).toBe(b.id);
    writes.push("transfer");
    if (change.source_id === a.id) {
      a.pbi_ids = [];
      c.pbi_ids = [item.id];
      return problem(route, 409, "sprint_conflict");
    }
    expect(change.source_id).toBe(c.id);
    c.pbi_ids = [];
    b.pbi_ids = [item.id];
    return route.fulfill({ status: 204 });
  });
  const state = await open(page, tree, "?view=backlog#product");
  const release = page.getByRole("combobox", { name: "Release for Card", exact: true });
  const sprint = page.getByRole("combobox", { name: "Sprint for Card", exact: true });
  await expect(
    page.getByRole("combobox", { name: "Sprint for Address", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText("Open PBI to estimate first.")).toBeVisible();
  page.once("dialog", (dialog) => dialog.dismiss());
  await release.selectOption(second.id);
  await expect(release).toHaveValue(first.id);
  expect(writes).toEqual([]);
  page.once("dialog", (dialog) => dialog.accept());
  await release.selectOption(second.id);
  await expect(release).toHaveValue(second.id);
  await expect(sprint).toHaveValue(a.id);
  const move = async (from: string) => {
    await sprint.selectOption(b.id);
    await page
      .getByRole("dialog", { name: "Move Card from " + from + " to Second?" })
      .getByRole("button", { name: "Move PBI" })
      .click();
  };
  await move("First");
  await expect(page.getByRole("alert")).toContainText("Sprint membership changed");
  await expect(sprint).toHaveValue(c.id);
  expect(writes).toEqual(["release", "transfer"]);
  await move("Third");
  await expect(sprint).toHaveValue(b.id);
  await expect(release).toHaveValue(second.id);
  expect(writes).toEqual(["release", "transfer", "transfer"]);
  expect(tree.pbis.map((p) => [p.id, p.priority])).toEqual(original);
  state.role = "viewer";
  await page.reload();
  await expect(titles(page)).toHaveCount(4);
  await expect(sprint).toHaveCount(0);
  await expect(release).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^New PBI$|^Plan sprint$/ })).toHaveCount(0);
  // The viewer must see the confirmed transfer and release together after a fresh load.
  await page.setViewportSize({ width: 375, height: 800 });
  await page
    .getByRole("navigation", { name: "Product views" })
    .getByRole("button", { name: "Sprints", exact: true })
    .press("Enter");
  const selected = page.getByLabel("Selected sprint");
  await selected.selectOption(b.id);
  const card = page.getByRole("article", { name: item.name, exact: true });
  await expect(card).toContainText(second.name);
  await page.reload();
  await expect(selected).toHaveValue(b.id);
  await expect(card).toContainText(second.name);
  await expect(page.getByRole("button", { name: "New sprint" })).toHaveCount(0);
  await selected.selectOption(c.id);
  await expect(card).toHaveCount(0);
  expect(writes).toEqual(["release", "transfer", "transfer"]);
});

test("backlog shortcuts keep the selected feature for creation and sprint planning", async ({
  page,
}) => {
  const tree = sprintTree();
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [] }];
  const hash = "#product/feature/" + checkout.id;
  await open(page, tree, "?view=backlog" + hash);
  await page.getByRole("button", { name: "New PBI", exact: true }).click();
  await expect(page.getByLabel("PBI title")).toBeFocused();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Feature" })).toHaveValue(
    checkout.id,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "New PBI", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Plan sprint", exact: true }).click();
  await expect(page.getByRole("button", { name: "Planning", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page).toHaveURL(new RegExp(hash + "$"));
  await expect(page.getByRole("button", { name: "Add Card to Delivery" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Address to Delivery" })).toHaveCount(0);
});

test("Explorer counts unique work, switches scope, resets and starts creation on the selected parent", async ({
  page,
}) => {
  const { tree } = plan();
  const state = await open(page, tree, "?view=backlog#product");
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  const button = (name: string) => nav.getByRole("button", { name, exact: true });
  await expect(button("All work")).toContainText("3");
  await expect(button(first.name)).toContainText("3");
  await expect(button(second.name)).toContainText("0");
  const heading = page.getByRole("heading", { name: "Product backlog" });
  const before = await heading.boundingBox();
  await button("Expand Ordering").press("Enter");
  await button("Checkout").click();
  const chip = page.getByRole("button", { name: "Clear branch Checkout" });
  await expect(chip).toHaveText("Checkout ×");
  await expect(page.getByRole("button", { name: "Show whole product" })).toHaveCount(0);
  expect((await heading.boundingBox())?.y).toBe(before?.y);
  await chip.press("Enter");
  await expect(button("All work")).toHaveAttribute("aria-current", "true");
  await button("Checkout").click();
  await expect(button("Checkout")).toHaveAttribute("aria-current", "true");
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  await expect(button("Checkout")).toHaveAttribute("aria-current", "true");
  await button("All work").click();
  await expect(button("All work")).toHaveAttribute("aria-current", "true");
  await button(first.name).click();
  await expect(button(first.name)).toHaveAttribute("aria-current", "true");
  await button("All work").click();
  await page.getByLabel("Group tree").selectOption("product");
  await button("Actions for Checkout").press("Enter");
  await button("Add PBI").press("Enter");
  await expect(page.getByLabel("PBI title")).toBeFocused();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Feature" })).toHaveValue(
    checkout.id,
  );
  await page.keyboard.press("Escape");
  state.role = "viewer";
  await page.reload();
  await page.getByLabel("Group tree").selectOption("product");
  await button("Expand Ordering").click();
  await expect(button("Checkout")).toBeVisible();
  await button("Actions for Checkout").press("Enter");
  await expect(button("View backlog")).toBeVisible();
  await expect(nav.getByRole("button", { name: /^Add / })).toHaveCount(0);
});

test("New PBI requires an explicit feature and keeps the filtered backlog on save", async ({
  page,
}) => {
  const { tree } = plan();
  await open(page, tree, "?view=backlog#product");
  await page.getByLabel("Search backlog").fill("Card");
  await page.getByRole("button", { name: "New PBI", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const submit = dialog.getByRole("button", { name: "Create draft PBI" });
  await expect(page.getByLabel("PBI title")).toBeFocused();
  await page.getByLabel("PBI title").fill("Refund");
  await expect(submit).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Feature", exact: true }).selectOption(checkout.id);
  await submit.click();
  await expect(dialog).toContainText("Created Refund");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByLabel("Search backlog")).toHaveValue("Card");
  await expect(titles(page)).toHaveText(["Card"]);
  expect(tree.pbis.at(-1)?.name).toBe("Refund");
});

test("creation keeps a rejected title and a later planning conflict cannot repeat the PBI write", async ({
  page,
}) => {
  const { tree } = plan();
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [] };
  tree.sprints = [sprint];
  await open(page, tree, "?view=backlog#product/feature/" + checkout.id);
  let attempts = 0;
  await page.route("**/api" + url + "/tree", (route) => {
    if (route.request().method() === "POST" && ++attempts === 1)
      return problem(route, 409, "assignment_changed");
    return route.fallback();
  });
  await page.route("**/tree/pbis/*/sprint", (route) => problem(route, 409, "sprint_conflict"));
  await page.getByRole("button", { name: "New PBI", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const submit = dialog.getByRole("button", { name: "Create draft PBI" });
  await dialog.getByLabel("PBI title").fill("Try again");
  await submit.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("PBI title")).toHaveValue("Try again");
  await expect(dialog.getByRole("combobox", { name: "Feature" })).toHaveValue(checkout.id);
  await submit.click();
  await expect(dialog).toContainText("Created Try again");
  const picker = dialog.getByRole("combobox", { name: "Add to sprint (optional)" });
  await picker.selectOption(sprint.id);
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(picker).toHaveValue("");
  await expect(submit).toHaveCount(0);
  expect(attempts).toBe(2);
  expect(tree.pbis.filter((item) => item.name === "Try again")).toHaveLength(1);
});

test("Escape dismisses only the innermost parent dialog and preserves the draft", async ({
  page,
}) => {
  const { tree } = plan();
  await open(page, tree, "?view=backlog#product");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("New PBI").click();
  await page.getByLabel("PBI title").fill("Keep this draft");
  await button("+ New feature").click();
  await page.getByLabel("New feature name").fill("Keep this feature");
  await button("+ New epic").click();
  await expect(page.getByLabel("New epic name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("+ New epic")).toBeFocused();
  await expect(page.getByLabel("New feature name")).toHaveValue("Keep this feature");
  await page.keyboard.press("Escape");
  await expect(button("+ New feature")).toBeFocused();
  await expect(page.getByLabel("PBI title")).toHaveValue("Keep this draft");
  await page.keyboard.press("Escape");
  await expect(button("New PBI")).toBeFocused();
});

test("a completed task protects its PBI goal", async ({ page }) => {
  const { tree, item, link } = plan();
  tree.tasks = [
    { id: crypto.randomUUID(), name: "Count orders", pbi_id: item.id, stage: "completed" },
  ];
  await open(page, tree, link(first.id), { ...emptySpecification(), goal: "Keep evidence" });
  await expect(page.getByText("Keep evidence")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit goal" })).toHaveCount(0);
});

test("inline goal retains the proposed text and requires review after a conflict", async ({
  page,
}) => {
  const { draft } = await specificationFixture(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const input = page.getByRole("textbox", { name: "Goal", exact: true });
  await button("Edit goal").click();
  await expect(input).toBeFocused();
  await input.fill("Cancelled");
  await input.press("Escape");
  await expect(button("Edit goal")).toBeFocused();
  expect(draft.revision).toBe(0);
  await button("Edit goal").press("Enter");
  await input.fill("Only available stock");
  Object.assign(draft, { goal: "Another goal", scope: "Keep this scope", revision: 1 });
  await button("Save goal").click();
  await expect(page.getByRole("alert")).toContainText("draft changed");
  await expect(input).toHaveValue("Only available stock");
  await button("Review saved version").click();
  await expect(page.getByText("Another goal", { exact: true })).toBeVisible();
  await button("Replace goal in revision 1").click();
  await expect(button("Edit goal")).toBeFocused();
  await page.reload();
  await expect(page.getByText("Only available stock", { exact: true })).toBeVisible();
  await expect(page.getByText("Keep this scope", { exact: true })).toBeVisible();
  await expect(page.getByText("Draft · Revision 2")).toBeVisible();
});
test("save just the goal and reopen from the same filtered backlog row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { draft } = await specificationFixture(page, true);
  await page.getByLabel("Search backlog").fill("Invoice");
  const row = titles(page).getByRole("button", { name: "Invoice" });
  await row.click();
  const panel = page.getByRole("dialog", { name: "Invoice" });
  await panel.getByRole("button", { name: "Edit goal" }).click();
  const input = panel.getByRole("textbox", { name: "Goal", exact: true });
  await input.fill("Provide a receipt");
  await panel.getByRole("button", { name: "Save goal" }).click();
  await expect(panel).toContainText("Revision 1");
  expect(draft.goal).toBe("Provide a receipt");
  await panel.getByRole("button", { name: "Close details" }).click();
  await expect(row).toBeFocused();
  await row.click();
  await expect(panel.getByText("Provide a receipt", { exact: true })).toBeVisible();
  await expect(panel.getByText("Edit specification")).toBeVisible();
});

test("edit the inspected specification and add a task without losing the filtered list", async ({
  page,
}) => {
  const { draft } = await specificationFixture(page, true);
  await page.getByLabel("Search backlog").fill("Invoice");
  const row = titles(page).getByRole("button", { name: "Invoice" });
  await row.click();
  const panel = page.getByRole("dialog", { name: "Invoice" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Edit specification").click();
  await page.getByRole("textbox", { name: "Goal", exact: true }).fill("Keep this goal");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Goal", exact: true })).toHaveValue(
    "Keep this goal",
  );
  await button("Save specification").click();
  await expect(panel).toContainText("Keep this goal");
  await button("Add task").click();
  await page.getByLabel("Task name").fill("Count orders");
  await button("Save task").click();
  await expect(panel).toContainText("Count orders");
  expect(draft.revision).toBe(2);
  await button("Close details").click();
  await expect(row).toBeFocused();
  await expect(page.getByLabel("Search backlog")).toHaveValue("Invoice");
});

test("reference search uses the whole product after filters and reload", async ({ page }) => {
  const { tree } = plan();
  tree.pbis[0].id = "01812233-0000-7000-8000-1111111ab123";
  tree.pbis[1].id = "01812233-0000-7000-8000-2222222ab123";
  tree.pbis[2].id = "01812233-0000-7000-8000-1111111ab124";
  await open(page, tree, "?view=backlog#product");
  const search = page.getByLabel("Search backlog");
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await search.fill("Card");
  const code = await list.locator("[title='" + tree.pbis[0].id + "']").innerText();
  expect(code).not.toBe("P-AB123");
  await page.reload();
  await search.fill(code.toLowerCase());
  await expect(titles(page)).toHaveText(["Card"]);
  await search.fill("p-ab124");
  await expect(titles(page)).toHaveText(["Invoice"]);
  await titles(page).getByRole("button").click();
  await expect(page.getByRole("dialog")).toContainText("P-AB124");
});

test("the sprint board follows available width at desktop, tablet and phone sizes", async ({
  page,
}) => {
  const tree = sprintTree();
  tree.sprints = [
    { id: crypto.randomUUID(), name: "Delivery", pbi_ids: tree.pbis.map((p) => p.id) },
  ];
  await open(page, tree, "?view=sprint#product");
  const lanes = page
    .getByRole("region", { name: "Sprint work" })
    .getByRole("heading", { level: 3 });
  for (const [width, columns] of [
    [1440, 4],
    [1024, 2],
    [390, 1],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        lanes.evaluateAll(
          (nodes) => new Set(nodes.map((n) => Math.round(n.getBoundingClientRect().left))).size,
        ),
      )
      .toBe(columns);
    const reference = page
      .getByRole("article", { name: "Card", exact: true })
      .getByRole("link", { name: "Open full PBI Card" });
    await expect(reference).toBeVisible();
    const lines = await reference.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return new Set(Array.from(text.getClientRects(), (r) => Math.round(r.top))).size;
    });
    expect(lines).toBe(1);
  }
});

test("compact actions keep focus and padding within the intended control", async ({ page }) => {
  const { tree } = plan();
  await open(page, tree, "?view=backlog");
  const filters = page.getByRole("group", { name: "Backlog filters" });
  const openFilter = filters.getByRole("button", { name: "Open", exact: true });
  await filters.getByRole("button", { name: "All", exact: true }).press("Shift+Tab");
  await expect(openFilter).toBeFocused();
  const ring = await openFilter.evaluate((el) => {
    const style = getComputedStyle(el);
    return parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
  });
  expect(ring).toBeLessThanOrEqual(0);
  await openFilter.click({ position: { x: 3, y: 12 } });
  await expect(openFilter).toHaveAttribute("aria-pressed", "true");
  await filters.click({ position: { x: 2, y: 12 } });
  await expect(openFilter).toHaveAttribute("aria-pressed", "true");
  const disabled = page.getByRole("button", { name: "Move Card up" });
  await disabled.hover();
  await expect(disabled).toHaveAttribute("aria-disabled", "true");
  await disabled.press("Enter");
  await expect(titles(page)).toHaveText(["Card", "Cash", "Invoice"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the last approved task moves its PBI out of review without accepting it", async ({
  page,
}) => {
  const tree = sprintTree();
  const [item, other, active, ready] = tree.pbis;
  item.stage = "in_review";
  other.stage = "ready";
  active.stage = "in_progress";
  ready.stage = "ready";
  const task: NonNullable<TreeSnapshot["tasks"]>[number] = {
    id: crypto.randomUUID(),
    name: "Check payment",
    pbi_id: item.id,
    stage: "in_review",
  };
  tree.tasks = [task];
  tree.sprints = [
    { id: crypto.randomUUID(), name: "Delivery", pbi_ids: tree.pbis.map((p) => p.id) },
  ];
  let writes = 0;
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toMatchObject({
        action: "complete",
        task_id: task.id,
        version: 4,
        spec_revision: 1,
      });
      writes++;
      item.stage = "implemented";
      task.stage = "completed";
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      json: {
        version: 4 + writes,
        spec_revision: 1,
        parent: { stage: item.stage, task_id: null, actions: [] },
        tasks: [
          { task_id: task.id, stage: task.stage, actions: writes ? ["reopen"] : ["complete"] },
        ],
        history: [],
      },
    });
  });
  await open(page, tree, "?view=sprint&board=true#product");
  const board = page.getByRole("region", { name: "Sprint work" });
  const progress = page.getByRole("region", { name: "Sprint progress" });
  const headers = board.getByRole("heading", { level: 3 });
  const press = (name: string) => board.getByRole("button", { name, exact: true }).press("Enter");
  await expect(headers).toHaveText([/To do.*2/, /In progress.*1/, /In review.*1/, /Done.*0/]);
  await expect(progress).toContainText("0 of 4 done · 2 underway");
  await press(item.name);
  await press("Actions and history");
  await press("Confirm implementation");
  await press("Confirm · Confirm implementation");
  await expect(headers).toHaveText([
    /To do.*2/,
    /In progress.*1/,
    /In review.*0/,
    /Implemented.*1/,
    /Done.*0/,
  ]);
  await expect(progress).toContainText("0 of 4 done · 1 underway · 1 implemented");
  await expect(board.getByRole("button", { name: "Reopen" })).toBeVisible();
  expect(writes).toBe(1);
  await press("Show individual tasks");
  await expect(headers).toHaveText([/To do.*2/, /In progress.*1/, /In review.*0/, /Done.*1/]);
  await expect(board.getByRole("article", { name: task.name })).toContainText("Completed");
  await expect(progress).toContainText("0 of 4 done · 1 underway · 1 implemented");
});

test("post-review stages keep their badges, scope and separate progress segments", async ({
  page,
}) => {
  const tree = sprintTree();
  const [testing, review, approved, done] = tree.pbis;
  testing.stage = "ready_for_test";
  review.stage = "in_review";
  approved.stage = "approved_for_release";
  done.stage = "done";
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: tree.pbis.map((p) => p.id) };
  tree.sprints = [sprint];
  await open(page, tree, "?view=sprint&board=true&sprint=" + sprint.id + "#product");
  const board = page.getByRole("region", { name: "Sprint work" });
  const progress = page.getByRole("region", { name: "Sprint progress" });
  const lane = board
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 3, name: /Implemented/ }) });
  await expect(lane.getByRole("article", { name: testing.name })).toContainText("Ready for test");
  await expect(lane.getByRole("article", { name: approved.name })).toContainText(
    "Approved for release",
  );
  await expect(progress).toContainText("1 of 4 done · 1 underway · 2 implemented");
  await expect(progress.locator("[aria-hidden=true] > span")).toHaveCount(4);
  for (const width of [1440, 1024, 320]) {
    await page.setViewportSize({ width, height: 840 });
    await expect.poll(() => board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await page.goto(url + "?view=sprint&board=true&sprint=" + sprint.id + epicLink);
  await expect(progress).toContainText("0 of 2 done · 0 underway · 2 implemented");
  await expect(board.getByRole("heading", { name: /In review.*0/ })).toBeVisible();
});

test("rename an epic from its heading, preserve the route and reject a stale edit", async ({
  page,
}) => {
  const tree = backlog();
  const epic = { ...tree.epics[0] };
  tree.epics[0] = epic;
  await open(page, tree, epicLink);
  const before = page.url();
  const trigger = page.getByRole("heading", { level: 1 }).getByRole("button", { name: "Ordering" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Rename epic" });
  const field = dialog.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await field.fill("   ");
  await expect(dialog.getByRole("button", { name: "Save name" })).toBeDisabled();
  await field.press("Escape");
  await expect(trigger).toBeFocused();
  let writes = 0;
  await page.route("**/tree/name", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      kind: "epic",
      id: epic.id,
      expected_name: "Ordering",
      name: "Order flow",
    });
    writes++;
    if (writes === 1) {
      epic.name = "New ordering";
      return problem(route, 409, "name_changed");
    }
    throw new Error("Unexpected retry");
  });
  await trigger.click();
  await field.fill(" Order flow ");
  await field.press("Enter");
  await expect(dialog.getByText(/This name changed/)).toBeVisible();
  await expect(field).toHaveValue(" Order flow ");
  await field.press("Escape");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New ordering");
  await expect(page).toHaveURL(before);
  expect(writes).toBe(1);
});

test.describe("rename from inspector", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("rename a PBI from its menu and refresh both the inspector and the list", async ({
    page,
  }) => {
    const tree = backlog();
    const item = tree.pbis.find((p) => p.name === "Card");
    if (!item) throw new Error("Missing card");
    await open(page, tree, "?view=backlog" + epicLink);
    const before = page.url();
    await page.route("**/tree/name", (route) => {
      expect(route.request().postDataJSON()).toEqual({
        kind: "pbi",
        id: item.id,
        expected_name: "Card",
        name: "Reserve portions",
      });
      item.name = "Reserve portions";
      return route.fulfill({ status: 204 });
    });
    await titles(page).getByRole("button", { name: "Card" }).tap();
    const inspector = page.getByRole("dialog", { name: "Card", exact: true });
    await inspector.getByRole("button", { name: "Actions for Card" }).tap();
    await inspector.getByRole("button", { name: "Rename" }).tap();
    const rename = page.getByRole("dialog", { name: "Rename PBI" });
    await rename.getByRole("textbox").fill("Reserve portions");
    await rename.getByRole("button", { name: "Save name" }).tap();
    await expect(page.getByRole("dialog", { name: "Reserve portions" })).toBeVisible();
    await page.getByRole("button", { name: "Close details" }).tap();
    await expect(page).toHaveURL(before);
    await page.reload();
    await expect(titles(page).getByRole("button", { name: "Reserve portions" })).toBeVisible();
  });
});

test("completed tasks keep their reviewed title and do not offer rename or editing", async ({
  page,
}) => {
  const tree = backlog();
  const pbi = tree.pbis[0];
  pbi.stage = "in_progress";
  const task = {
    id: crypto.randomUUID(),
    name: "Check receipt",
    pbi_id: pbi.id,
    stage: "completed",
  } as const;
  tree.tasks = [task];
  const draft = emptySpecification();
  draft.tasks = [{ id: task.id, name: task.name, change: "Verify", limits: "", criterion_ids: [] }];
  await open(page, tree, "#product/task/" + task.id, draft);
  const content = page.locator("[data-product-body]");
  await expect(content.getByRole("heading", { level: 1 })).toHaveText(task.name);
  await expect(content.getByRole("heading", { level: 1 }).getByRole("button")).toHaveCount(0);
  await expect(content.getByRole("button", { name: "Edit task" })).toHaveCount(0);
  await content.getByRole("button", { name: "Actions for Check receipt" }).click();
  await expect(
    content.getByRole("group", { name: "Actions for Check receipt" }).getByRole("button"),
  ).toHaveText(["View backlog", "Move to…", "Reorder…", "Duplicate…", "Archive…", "Delete…"]);
  await page.getByRole("button", { name: "Move to…", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Move Check receipt" })).toContainText(
    "Started or reviewed tasks",
  );
  await expect(page.getByRole("button", { name: "Move task", exact: true })).toHaveCount(0);
});

test("Overview returns from a selected detail and Back restores its path", async ({ page }) => {
  const hash = "#product/feature/" + checkout.id;
  await open(page, backlog(), hash);
  const nav = page.getByRole("navigation", { name: "Product views" });
  await expect(nav.getByRole("button")).toHaveText(["Overview", "Backlog", "Releases", "Sprints"]);
  await expect(nav.locator("button svg")).toHaveCount(4);
  const overview = nav.getByRole("button", { name: "Overview" });
  await expect(overview).toHaveAttribute("aria-pressed", "true");
  await overview.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(product.name);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Overview");
  await page.goBack();
  await expect(page).toHaveURL(url + hash);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Checkout");
});

test("move a feature and its empty release scope with the keyboard", async ({ page }) => {
  const tree = backlog();
  const delivery = tree.epics[1];
  const feature = tree.features[0];
  const hash = "#product/feature/" + feature.id;
  await open(page, tree, hash);
  let writes = 0;
  await page.route("**/api" + url + "/tree/move", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      kind: "feature",
      id: feature.id,
      source_id: ordering.id,
      destination_id: delivery.id,
      release_ids: feature.release_ids,
    });
    tree.features[0] = { ...feature, epic_id: delivery.id };
    delivery.release_ids = [...feature.release_ids];
    writes++;
    return route.fulfill({ status: 204 });
  });
  const trigger = page
    .locator("[data-product-body]")
    .getByRole("button", { name: "Actions for Checkout", exact: true });
  await trigger.press("Enter");
  await page.getByRole("button", { name: "Move to…", exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Move Checkout" });
  await dialog.getByLabel("New epic").selectOption(delivery.id);
  await expect(dialog).toContainText(second.name);
  expect(writes).toBe(0);
  await dialog.getByRole("button", { name: "Move feature" }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Collapse Delivery" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "DeliveryCheckout",
  );
  await expect(page).toHaveURL(url + hash);
  expect(writes).toBe(1);
});

test.describe("touch structural moves", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("preview a PBI move from the inspector and reject an obsolete plan", async ({ page }) => {
    const tree = backlog();
    const item = tree.pbis[0];
    const shipping = tree.features[1];
    await open(page, tree, "?view=backlog#product");
    let writes = 0;
    await page.route("**/api" + url + "/tree/move", (route) => {
      writes++;
      expect(route.request().postDataJSON()).toEqual({
        kind: "pbi",
        id: item.id,
        source_id: item.feature_id,
        destination_id: shipping.id,
        release_id: first.id,
        sprint_id: null,
      });
      return problem(route, 409, "move_changed");
    });
    await titles(page).getByRole("button", { name: "Card" }).tap();
    const panel = page.getByRole("dialog", { name: "Card" });
    await panel.getByRole("button", { name: "Actions for Card" }).tap();
    await panel.getByRole("button", { name: "Move to…", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Move Card" });
    await dialog.getByLabel("New feature").selectOption(shipping.id);
    await expect(dialog).toContainText(first.name);
    await dialog.getByRole("button", { name: "Move PBI" }).tap();
    await expect(dialog.getByRole("alert")).toContainText("no longer available");
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(panel).toBeVisible();
    expect(writes).toBe(1);
  });
});

test("reconcile a draft task against the destination revision and follow its bookmark", async ({
  page,
}) => {
  const tree = backlog();
  const source = tree.pbis[0],
    target = tree.pbis[3];
  const old = { id: crypto.randomUUID(), text: "Source check" },
    next = { id: crypto.randomUUID(), text: "Destination check" };
  const task = {
    id: crypto.randomUUID(),
    name: "Count portions",
    change: "Count",
    limits: "",
    criterion_ids: [old.id],
  };
  tree.tasks = [{ id: task.id, name: task.name, pbi_id: source.id }];
  const draft = { ...emptySpecification(), revision: 2, tasks: [task], criteria: [old] };
  const dest: Specification = { ...emptySpecification(), revision: 3, criteria: [next] };
  await open(page, tree, "#" + first.id + "/task/" + task.id, draft);
  await page.route("**/api" + url + "/tree/pbis/" + target.id + "/specification", (route) =>
    route.fulfill({ json: dest }),
  );
  await page.route("**/api" + url + "/tree/move", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      kind: "task",
      id: task.id,
      source: { id: source.id, revision: 2, release_id: first.id, sprint_id: null },
      destination: { id: target.id, revision: 3, release_id: null, sprint_id: null },
      criterion_ids: [next.id],
    });
    tree.tasks = [{ id: task.id, name: task.name, pbi_id: target.id }];
    dest.tasks = [{ ...task, criterion_ids: [next.id] }];
    dest.revision++;
    draft.tasks = [];
    draft.revision++;
    return route.fulfill({ status: 204 });
  });
  await page
    .locator("[data-product-body]")
    .getByRole("button", { name: "Actions for Count portions" })
    .click();
  await page.getByRole("button", { name: "Move to…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Move Count portions" });
  await dialog.getByLabel("New PBI").selectOption(target.id);
  await expect(dialog).toContainText(old.text);
  const move = dialog.getByRole("button", { name: "Move task" });
  await expect(move).toBeDisabled();
  await dialog.getByLabel(next.text).check();
  await move.click();
  await expect(page).toHaveURL(url + "#unscheduled/task/" + task.id);
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "RefundCount portions",
  );
  await expect(page.getByText(next.text, { exact: true })).toBeVisible();
});

test("drag a feature to reorder siblings or preview a different parent", async ({ page }) => {
  const tree = backlog();
  const other = { ...checkout, id: crypto.randomUUID(), name: "Shopping cart" };
  tree.features.push(other);
  const hash = "#product/feature/" + checkout.id;
  await open(page, tree, hash);
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  const row = (name: string) => nav.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog", { name: "Reorder · Shopping cart" });
  let requests = 0;
  await page.route("**/api" + url + "/tree/order", (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({
      kind: "feature",
      parent_id: ordering.id,
      id: other.id,
      target_id: checkout.id,
      expected: [checkout.id, other.id],
      visible: [checkout.id, other.id],
    });
    tree.features = [other, ...tree.features.filter((f) => f.id !== other.id)];
    return route.fulfill({ status: 204 });
  });
  await row("Shopping cart").dragTo(row("Checkout"));
  await expect(modal.getByRole("spinbutton")).toHaveValue("1");
  await modal.getByRole("button", { name: "Save position" }).click();
  await expect(modal).toHaveCount(0);
  await page.reload();
  await expect(nav.getByRole("button", { name: /^(Shopping cart|Checkout)$/ })).toHaveText([
    "Shopping cart",
    "Checkout",
  ]);
  await row("Shopping cart").dragTo(row("Delivery"));
  const move = page.getByRole("dialog", { name: "Move Shopping cart" });
  await expect(move.getByLabel("New epic")).toHaveValue(tree.epics[1].id);
  await page.keyboard.press("Escape");
  await expect(move).toHaveCount(0);
  expect(requests).toBe(1);
});

test("filtered priority shows global positions and preserves hidden slots on keyboard save", async ({
  page,
}) => {
  const tree = backlog();
  const [card, address, invoice, refund] = tree.pbis;
  await open(page, tree, "?view=backlog" + epicLink);
  const token = crypto.randomUUID();
  await page.route("**/api" + url + "/tree/order", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      kind: "pbi",
      id: invoice.id,
      target_id: card.id,
      visible: [card.id, invoice.id],
      expected: [refund, card, address, invoice].map(({ id, priority, release_id }) => ({
        id,
        priority,
        release_id,
      })),
    });
    [card.priority, invoice.priority] = [invoice.priority, card.priority];
    return route.fulfill({ status: 204, headers: { "X-Undo-Id": token } });
  });
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await list.getByRole("button", { name: "Actions for Invoice" }).press("Enter");
  await page.getByRole("button", { name: "Change priority…" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Change priority · Invoice" });
  const input = dialog.getByRole("spinbutton");
  await expect(input).toHaveValue("4");
  await expect(dialog).toContainText("Visible positions · 2, 4");
  await input.fill("3");
  await expect(dialog.getByRole("button", { name: "Save position" })).toBeDisabled();
  await input.fill("2");
  await input.press("Enter");
  await expect(titles(page)).toHaveText(["Invoice", "Card"]);
  await page.route("**/tree/undo/" + token, (route) => {
    expect(route.request().method()).toBe("POST");
    return problem(route, 409, "backlog_changed");
  });
  await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect(page.getByText(/Could not undo. Someone changed the order/)).toBeVisible();
  await page.goto(url + "?view=backlog#product");
  await expect(titles(page)).toHaveText(["Refund", "Invoice", "Address", "Card"]);
});

test("backlog drag rejects a stale target without replay and refreshes the global order", async ({
  page,
}) => {
  const tree = backlog();
  await open(page, tree, "?view=backlog#product");
  let requests = 0;
  await page.route("**/api" + url + "/tree/order", (route) => {
    requests++;
    tree.pbis[2].priority = 3;
    tree.pbis[0].priority = 1;
    return problem(route, 409, "backlog_changed");
  });
  await titles(page)
    .getByRole("button", { name: "Invoice" })
    .dragTo(titles(page).getByRole("button", { name: "Refund" }));
  const dialog = page.getByRole("dialog", { name: "Change priority · Invoice" });
  await expect(dialog.getByRole("spinbutton")).toHaveValue("1");
  await dialog.getByRole("button", { name: "Save position" }).click();
  await expect(dialog.getByRole("alert")).toContainText("backlog changed");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(titles(page)).toHaveText(["Refund", "Invoice", "Address", "Card"]);
  expect(requests).toBe(1);
});

test.describe("touch reorder", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("jump to the top without dragging", async ({ page }) => {
    const tree = backlog();
    await open(page, tree, "?view=backlog#product");
    const token = crypto.randomUUID();
    const original = structuredClone(tree.pbis);
    await page.route("**/tree/undo/" + token, (route) => {
      tree.pbis = original;
      return route.fulfill({ status: 204 });
    });
    await page.route("**/api" + url + "/tree/order", (route) => {
      tree.pbis[2].priority = 4;
      tree.pbis[0].priority = 2;
      tree.pbis[1].priority = 1;
      tree.pbis[3].priority = 3;
      return route.fulfill({ status: 204, headers: { "X-Undo-Id": token } });
    });
    await page
      .getByRole("list", { name: "Prioritized PBIs" })
      .getByRole("button", { name: "Actions for Invoice" })
      .tap();
    await page.getByRole("button", { name: "Change priority…" }).tap();
    const dialog = page.getByRole("dialog", { name: "Change priority · Invoice" });
    await dialog.getByRole("spinbutton").fill("1");
    await dialog.getByRole("button", { name: "Save position" }).tap();
    await expect(titles(page)).toHaveText(["Invoice", "Refund", "Card", "Address"]);
    await page.getByRole("button", { name: "Undo", exact: true }).tap();
    await expect(titles(page)).toHaveText(["Refund", "Card", "Address", "Invoice"]);
  });
});

test("sprint board and list priority keep hidden product slots fixed", async ({ page }) => {
  const { tree } = plan();
  const sprint = {
    id: crypto.randomUUID(),
    name: "Delivery",
    pbi_ids: [tree.pbis[0].id, tree.pbis[2].id],
  };
  tree.sprints = [sprint];
  await open(page, tree, "?view=sprint&sprint=" + sprint.id + "&board=true#product");
  for (const section of [
    page.getByRole("region", { name: "Sprint work" }),
    page.getByRole("list", { name: "Sprint PBIs" }),
  ]) {
    await section.getByRole("button", { name: "Actions for Invoice" }).click();
    await page.getByRole("button", { name: "Change priority…" }).click();
    const modal = page.getByRole("dialog", { name: "Change priority · Invoice" });
    await expect(modal).toContainText("Visible positions · 1, 3");
    await modal.getByRole("spinbutton").fill("2");
    await expect(modal.getByRole("button", { name: "Save position" })).toBeDisabled();
    await page.keyboard.press("Escape");
    if (await page.getByRole("region", { name: "Sprint work" }).isVisible())
      await page.getByRole("button", { name: "List", exact: true }).click();
  }
});

test("duplicate a PBI once with a new parent and no scheduling or children", async ({ page }) => {
  const tree = backlog();
  const source = tree.pbis[0];
  const initial = { ...source };
  await open(page, tree, "?view=backlog#product", {
    ...emptySpecification(),
    revision: 2,
    goal: "Reduce waste",
  });
  const row = page.getByRole("list", { name: "Prioritized PBIs" });
  const launch = async () => {
    await row.getByRole("button", { name: "Actions for " + source.name }).press("Enter");
    await page.getByRole("button", { name: "Duplicate…" }).press("Enter");
  };
  let requests = 0;
  const name = "Collect on Friday";
  await page.route("**/tree/duplicate", (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({
      kind: "pbi",
      id: source.id,
      expected_name: source.name,
      name,
      feature_id: tree.features[1].id,
      revision: 2,
    });
    const item = { id: crypto.randomUUID(), name };
    tree.pbis.push({ ...item, feature_id: tree.features[1].id, priority: 5, release_id: null });
    return route.fulfill({ json: item });
  });
  await launch();
  const modal = page.getByRole("dialog", { name: "Duplicate PBI" });
  await expect(modal.getByLabel("Name", { exact: true })).toHaveValue("Copy of " + source.name);
  await modal.locator("summary").click();
  await expect(modal.getByText("Reduce waste")).toBeVisible();
  await modal.getByRole("button", { name: "Cancel" }).click();
  expect(requests).toBe(0);
  await launch();
  await modal.getByLabel("Feature").selectOption(tree.features[1].id);
  await modal.getByLabel("Name", { exact: true }).fill(name);
  await modal.locator("form").evaluate((form) => {
    if (!(form instanceof HTMLFormElement)) throw new Error("Missing copy form");
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(modal).toHaveCount(0);
  await page.reload();
  await expect(titles(page).first()).toHaveText(name);
  expect(requests).toBe(1);
  expect(source).toEqual(initial);
});

test.describe("touch duplicate", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("feature preview keeps the chosen name on rejection", async ({ page }) => {
    const tree = backlog();
    await open(page, tree, "#product/feature/" + checkout.id);
    await page.route("**/tree/duplicate", (route) =>
      route.fulfill({ status: 409, json: { code: "name_changed" } }),
    );
    await page
      .locator("[data-product-body]")
      .getByRole("button", { name: "Actions for Checkout" })
      .tap();
    await page.getByRole("button", { name: "Duplicate…" }).tap();
    const modal = page.getByRole("dialog", { name: "Duplicate feature" });
    await expect(modal).toContainText("empty feature");
    await modal.getByLabel("Name", { exact: true }).fill("Quick checkout");
    await modal.getByRole("button", { name: "Duplicate" }).tap();
    await expect(modal.getByRole("alert")).toBeVisible();
    await expect(modal.getByLabel("Name", { exact: true })).toHaveValue("Quick checkout");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  });
});

test("archive a feature by keyboard, return home and find it after reload", async ({ page }) => {
  const { tree } = plan();
  const hash = "#product/feature/" + checkout.id;
  await open(page, tree, hash);
  const target = { kind: "feature", id: checkout.id };
  const root = { ...target, name: checkout.name };
  const children = tree.pbis.map((p) => ({ id: p.id, name: p.name, kind: "pbi", stage: "draft" }));
  const entry = {
    id: crypto.randomUUID(),
    product_id: product.id,
    path: [product.name, "Ordering"],
    root,
    count: children.length,
    state: "archived",
  };
  let saves = 0;
  await page.route("**/tree/impact", (route) => {
    expect(route.request().postDataJSON()).toEqual(target);
    return route.fulfill({ json: { root, children, version: "reviewed" } });
  });
  await page.route("**/tree/retire", (route) => {
    saves++;
    expect(route.request().postDataJSON()).toEqual({
      target,
      state: "archived",
      version: "reviewed",
    });
    tree.features = [];
    tree.pbis = [];
    return route.fulfill({ json: entry });
  });
  await page.route("**/tree/recovery", (route) => route.fulfill({ json: [entry] }));
  const launch = async () => {
    await page
      .locator("[data-product-body]")
      .getByRole("button", { name: "Actions for Checkout" })
      .press("Enter");
    await page.getByRole("button", { name: "Archive…", exact: true }).press("Enter");
  };
  await launch();
  const modal = page.getByRole("dialog", { name: "Archive feature" });
  await expect(modal).toContainText("3 nested items");
  await expect(modal).toContainText("Invoice");
  await page.keyboard.press("Escape");
  expect(saves).toBe(0);
  await launch();
  await modal.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page).toHaveURL(/#product$/);
  await page.reload();
  const nav = page.getByRole("navigation", { name: "Product hierarchy" });
  await expect(nav.getByRole("button", { name: "Checkout" })).toHaveCount(0);
  await nav.getByRole("button", { name: "Archive & trash" }).click();
  const list = page.getByRole("dialog", { name: "Archive & trash" });
  await expect(list).toContainText("Checkout");
  await expect(list).toContainText("Archived feature");
  await expect(list).toContainText("Meal Picker / Ordering");
  await page.route("**/tree/recovery/" + entry.id, (route) =>
    route.fulfill({
      status: 409,
      json: { code: "restore_parent", detail: "Restore parent", request_id: requestId },
    }),
  );
  const restore = list.getByRole("button", { name: "Restore Checkout" });
  await restore.press("Enter");
  await expect(list).toContainText("Restore the parent first");
  await page.route("**/tree/recovery/" + entry.id, (route) => route.fulfill({ status: 204 }));
  await page.route("**/tree/recovery", (route) => route.fulfill({ json: [] }));
  await restore.click();
  await expect(list).toContainText("No archived items");
  expect(saves).toBe(1);
});

test.describe("touch archive", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("loss of edit access rejects a stale preview and hides recovery on reload", async ({
    page,
  }) => {
    const { tree } = plan();
    const state = await open(page, tree, "#product/feature/" + checkout.id);
    const root = { kind: "feature", id: checkout.id, name: checkout.name };
    await page.route("**/tree/impact", (route) =>
      route.fulfill({ json: { root, children: [], version: "old" } }),
    );
    await page.route("**/tree/retire", (route) =>
      route.fulfill({ status: 403, json: { code: "permission_denied" } }),
    );
    await page
      .locator("[data-product-body]")
      .getByRole("button", { name: "Actions for Checkout" })
      .tap();
    await page.getByRole("button", { name: "Archive…", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Archive feature" });
    await dialog.getByRole("button", { name: "Archive", exact: true }).tap();
    await expect(dialog.getByRole("alert")).toBeVisible();
    state.role = "viewer";
    await page.reload();
    await page.getByRole("button", { name: "Explorer", exact: true }).tap();
    const nav = page.getByRole("navigation", { name: "Product hierarchy" });
    await expect(nav.getByRole("button", { name: "Checkout", exact: true })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Archive & trash" })).toHaveCount(0);
  });
});

test("preview a draft deletion, cancel, then confirm the reviewed item only", async ({ page }) => {
  const { tree, item } = plan();
  const target = { kind: "pbi", id: item.id };
  const root = { ...target, name: item.name };
  await open(page, tree, "?view=backlog#product");
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await page.route("**/tree/impact", (route) =>
    route.fulfill({
      json: { root, version: "draft", children: [], links: [{ ...first, kind: "release" }] },
    }),
  );
  let saves = 0;
  await page.route("**/tree/retire", (route) => {
    saves++;
    expect(route.request().postDataJSON()).toEqual({ target, state: "trashed", version: "draft" });
    tree.pbis = tree.pbis.filter((p) => p.id !== item.id);
    return route.fulfill({
      json: { root, product_id: product.id, id: crypto.randomUUID(), state: "trashed", count: 0 },
    });
  });
  const launch = async () => {
    await list.getByRole("button", { name: "Actions for Invoice" }).press("Enter");
    await page.getByRole("button", { name: "Delete…" }).press("Enter");
  };
  await launch();
  const modal = page.getByRole("dialog", { name: "Delete PBI" });
  await expect(modal).toContainText("No nested items");
  await expect(modal).toContainText(first.name);
  await modal.getByRole("button", { name: "Cancel" }).click();
  expect(saves).toBe(0);
  await launch();
  await modal.getByRole("button", { name: "Move to trash" }).press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(titles(page)).toHaveText(["Card", "Cash"]);
  expect(saves).toBe(1);
});

test.describe("touch trash", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("started work offers an archive preview without removing anything", async ({ page }) => {
    const { tree, item } = plan();
    await open(page, tree, "#product/pbi/" + item.id);
    const root = { kind: "pbi", id: item.id, name: item.name };
    await page.route("**/tree/impact", (route) =>
      route.fulfill({
        json: { root, version: "started", children: [], blocked: "This work has started." },
      }),
    );
    await page
      .locator("[data-product-body]")
      .getByRole("button", { name: "Actions for Invoice" })
      .tap();
    await page.getByRole("button", { name: "Delete…" }).tap();
    const modal = page.getByRole("dialog", { name: "Delete PBI" });
    await expect(modal).toContainText("This work has started.");
    await expect(modal.getByRole("button", { name: "Move to trash" })).toHaveCount(0);
    await modal.getByRole("button", { name: "Review archive" }).tap();
    const archive = page.getByRole("dialog", { name: "Archive PBI" });
    await expect(archive.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
    await archive.getByRole("button", { name: "Cancel" }).tap();
    await expect(archive).toHaveCount(0);
  });
});

test("relocate nested work by keyboard before trashing only the parent", async ({ page }) => {
  const { tree } = plan();
  await open(page, tree, "#product/feature/" + checkout.id);
  const root = { kind: "feature", id: checkout.id, name: checkout.name };
  const destination = { ...root, id: crypto.randomUUID(), name: "Delivery" };
  const children = tree.pbis.map((p) => ({ ...p, kind: "pbi" }));
  await page.route("**/tree/impact", (route) =>
    route.fulfill({ json: { root, children, destinations: [destination], version: "current" } }),
  );
  await page.route("**/tree/retire", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      target: { kind: "feature", id: checkout.id },
      state: "trashed",
      version: "current",
      destination_id: destination.id,
    });
    return route.fulfill({ status: 409, json: { code: "impact_changed" } });
  });
  await page
    .locator("[data-product-body]")
    .getByRole("button", { name: "Actions for Checkout" })
    .press("Enter");
  await page.getByRole("button", { name: "Delete…", exact: true }).press("Enter");
  const modal = page.getByRole("dialog", { name: "Delete feature" });
  await expect(modal.getByRole("button", { name: "Move to trash" })).toBeVisible();
  await modal.getByLabel("Nested work").selectOption(destination.id);
  await expect(modal).toContainText("Only Checkout goes to Trash");
  await modal.getByRole("button", { name: "Move work and trash parent" }).press("Enter");
  await expect(modal.getByRole("alert")).toBeVisible();
  await expect(modal.getByLabel("Nested work")).toHaveValue(destination.id);
});

test("undo a deleted draft from the open inspector and preserve later edits", async ({ page }) => {
  const { tree, item } = plan();
  const original = tree.pbis.slice();
  const token = crypto.randomUUID();
  const root = { kind: "pbi", name: item.name, id: item.id };
  await open(page, tree, "?view=backlog#product");
  await page.route("**/tree/impact", (route) =>
    route.fulfill({ json: { root, version: "draft", children: [] } }),
  );
  await page.route("**/tree/retire", (route) => {
    tree.pbis = tree.pbis.filter((x) => x.id !== item.id);
    return route.fulfill({
      headers: { "X-Undo-Id": token },
      json: { id: crypto.randomUUID(), root, product_id: product.id, state: "trashed", count: 0 },
    });
  });
  await page.route("**/tree/undo/" + token, (route) => {
    tree.pbis = original.map((x) => (x.id === item.id ? x : { ...x, name: "Edited " + x.name }));
    return route.fulfill({ status: 204 });
  });
  await titles(page).getByRole("button", { name: "Invoice" }).click();
  const drawer = page.getByRole("dialog", { name: "Invoice", exact: true });
  await drawer.getByRole("button", { name: "Actions for Invoice" }).click();
  await page.getByRole("button", { name: "Delete…", exact: true }).click();
  await page.getByRole("button", { name: "Move to trash", exact: true }).click();
  await expect(titles(page)).toHaveText(["Card", "Cash"]);
  await titles(page).getByRole("button", { name: "Card" }).click();
  const other = page.getByRole("dialog", { name: "Card", exact: true });
  await other.getByRole("button", { name: "Undo", exact: true }).press("Enter");
  await expect(titles(page)).toHaveText(["Edited Card", "Edited Cash", "Invoice"]);
});

test("product controls keep the backlog toolbar stable and actions last", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await open(page, backlog(), "?view=backlog#product");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const search = page.getByLabel("Search backlog");
  const controls = [
    search,
    button("Plan sprint"),
    button("Progress"),
    page.getByRole("group", { name: "Backlog filters" }),
  ];
  const positions = () =>
    Promise.all(
      controls.map((el) =>
        el.evaluate((node) => {
          const { x, y, height } = node.getBoundingClientRect();
          return { x, y, height };
        }),
      ),
    );
  const before = await positions();
  for (const name of ["All", "No sprint", "No release", "No estimate", "Clear filters"]) {
    await button(name).click();
    expect(await positions()).toEqual(before);
  }
  expect(new Set(before.map(({ y, height }) => [y, height].join("/"))).size).toBe(1);
  await page.goto(url + "?view=backlog" + epicLink);
  const scope = page.getByRole("group", { name: "Current scope" });
  await expect(scope).toBeVisible();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const scoped = await positions();
    const group = page.getByRole("group", { name: "Backlog filters" });
    expect(await group.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await button("No release").click();
    expect(await positions()).toEqual(scoped);
    expect(scoped[0].y).toBe(scoped[1].y);
    expect(scoped[2].y).toBe(scoped[3].y);
    await button("Clear filters").click();
  }
  await page.setViewportSize({ width: 1440, height: 940 });
  const row = page.getByRole("list", { name: "Prioritized PBIs" }).getByRole("listitem").first();
  const dots = row.getByRole("button", { name: /^Actions for/ });
  const right = await row.evaluate((el) => el.getBoundingClientRect().right);
  expect(right - (await dots.evaluate((el) => el.getBoundingClientRect().right))).toBeLessThan(12);
});
test("product controls separate settings and creation on desktop and phone", async ({ page }) => {
  await open(page, backlog(), "#product");
  await expect(page.getByText("Create epic or release")).toHaveCount(0);
  for (const kind of ["epic", "release"]) {
    const trigger = page.getByRole("button", { name: "New " + kind, exact: true });
    await trigger.press("Enter");
    await expect(page.getByLabel("New " + kind + " name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const explorer = page.getByRole("button", { name: "Explorer", exact: true });
  await explorer.click();
  await page.getByRole("link", { name: "Product settings" }).press("Enter");
  await expect(page).toHaveURL(/view=settings/);
  await expect(explorer).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Product settings", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Product policy" })).toBeVisible();
  await page.getByRole("button", { name: "Manage access" }).click();
  const access = page.getByRole("dialog", { name: "Access to Meal Picker" });
  await expect(access).toBeVisible();
  await access.getByRole("button", { name: "Close", exact: true }).click();
  await page.goBack();
  await expect(page.getByRole("button", { name: "New epic", exact: true })).toBeVisible();
});

test("objective dialog preserves a conflicting draft and saves both fields together", async ({
  page,
}) => {
  const tree: TreeSnapshot = backlog();
  const state = await open(page, tree, "#product");
  await page.route("**/api" + url + "/tree/objective", (route) => {
    const body = zObjectiveEdit.parse(route.request().postDataJSON());
    expect(body).toEqual({
      expected: { objective: tree.objective ?? null, purpose: null },
      value: { objective: "Serve lunch", purpose: "Fresh meals" },
    });
    if (!tree.objective) {
      tree.objective = "Serve breakfast";
      return problem(route, 409, "description_changed");
    }
    Object.assign(tree, body.value);
    return route.fulfill({ status: 204 });
  });
  const edit = page.getByRole("button", { name: "Edit objective and purpose" });
  await page.getByRole("button", { name: "Set an objective" }).click();
  const input = page.getByRole("textbox", { name: "Current objective" });
  await expect(input).toBeFocused();
  await input.fill("Serve lunch");
  await page.getByLabel("Product purpose").fill("Fresh meals");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(page.getByText(/This description changed/)).toBeVisible();
  await expect(input).toHaveValue("Serve lunch");
  await expect(page.getByLabel("Product purpose")).toHaveValue("Fresh meals");
  await input.press("Escape");
  await expect(edit).toBeFocused();
  await expect(page.getByText("Serve breakfast")).toBeVisible();
  await edit.click();
  await input.fill("Serve lunch");
  await page.getByLabel("Product purpose").fill("Fresh meals");
  await save.click();
  await expect(page.getByText("Serve lunch")).toBeVisible();
  await expect(page.getByText("Fresh meals")).toBeVisible();
  await expect(edit).toBeFocused();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByText("Serve lunch")).toBeVisible();
  await expect(page.getByText("Fresh meals")).toBeVisible();
  await expect(edit).toHaveCount(0);
});

test.describe("touch descriptions", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("epic and feature fields stay separate", async ({ page }) => {
    const tree = backlog();
    await open(page, tree, "#product/epic/" + ordering.id);
    await page.getByRole("button", { name: "Add Problem", exact: true }).tap();
    await expect(page.getByRole("textbox", { name: "Problem" })).toBeFocused();
    await page.getByRole("button", { name: "Cancel", exact: true }).tap();
    await page.goto(url + "#product/feature/" + checkout.id);
    await page.getByRole("button", { name: "Add Business rules" }).tap();
    await expect(page.getByRole("textbox", { name: "Business rules" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Add Problem" })).toHaveCount(0);
  });
});

test("Overview opens decisions in place and links to real sprint and release scope", async ({
  page,
}) => {
  const { tree, item } = plan();
  tree.objective = "Reduce queues";
  tree.epics = [{ ...ordering, outcome: "Fewer delays" }];
  item.stage = "in_review";
  const sprint = { id: crypto.randomUUID(), name: "Lunch", pbi_ids: [item.id] };
  tree.sprints = [sprint];
  const state = await open(page, tree, "#product");
  await expect(page.getByText("Reduce queues")).toBeVisible();
  await expect(page.getByText("Fewer delays")).toBeVisible();
  const row = page
    .getByRole("region", { name: "Needs attention" })
    .getByRole("button", { name: /Invoice/ });
  await expect(row).toBeInViewport();
  await row.press("Enter");
  await page.getByRole("button", { name: "Open full PBI" }).click();
  await page.getByRole("button", { name: "Back to overview" }).click();
  await expect(row).toBeFocused();
  await expect(page.getByText("2 outside a sprint")).toBeVisible();
  await page.getByRole("link", { name: /Lunch/ }).click();
  await expect(page.getByLabel("Selected sprint")).toHaveValue(sprint.id);
  await page.goBack();
  await page.getByRole("link", { name: /v1.0.0/ }).click();
  await expect(page).toHaveURL(new RegExp("view=releases#" + first.id));
  await page.goBack();
  state.role = "viewer";
  await page.reload();
  await expect(row).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit objective and purpose" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New epic", exact: true })).toHaveCount(0);
});

test("epic explains its scope and restores the contributing feature on return", async ({
  page,
}) => {
  const { tree } = plan();
  tree.epics = [{ ...ordering, problem: "A".repeat(1500), measure: "One minute" }];
  tree.features = [{ ...checkout, capability: "Reserve portions" }];
  tree.pbis[0].stage = "cancelled";
  tree.pbis[1].stage = "done";
  const state = await open(page, tree, epicLink);
  const region = page.getByRole("region", { name: "Contributing features" });
  const row = region.getByRole("button", { name: /^Checkout/ });
  await expect(row).toContainText("Reserve portions");
  await expect(row).toContainText("1 open");
  await expect(page.getByText("One minute")).toBeVisible();
  await row.press("Enter");
  await expect(page).toHaveURL(url + "#" + first.id + "/feature/" + checkout.id);
  await page.goBack();
  await expect(row).toBeFocused();
  await region.getByRole("link", { name: "View backlog" }).click();
  await expect(page).toHaveURL(url + "?view=backlog" + epicLink);
  await page.goBack();
  state.role = "viewer";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(row).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Success measure" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New feature", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("epic creation bookmark opens the feature dialog once in the selected release", async ({
  page,
}) => {
  const { tree } = plan();
  await open(page, tree, "?create=feature" + epicLink);
  await expect(page.getByLabel("New feature name")).toBeFocused();
  await expect(page.getByRole("dialog")).toContainText(first.name);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(url + epicLink);
  await page.reload();
  await expect(page.getByRole("button", { name: "New feature", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test.describe("objective artwork", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("one dialog keeps the objective visible and landscapes in proportion", async ({ page }) => {
    const tree = plan().tree;
    await open(page, tree, "#product");
    const card = page.getByRole("region", { name: "Current objective" });
    const start = card.getByRole("button", { name: "Set an objective" });
    await expect(card.getByRole("button")).toHaveCount(1);
    const height = await card.evaluate((e) => e.clientHeight);
    await start.tap();
    const dialog = page.getByRole("dialog", { name: "Edit objective and purpose" });
    await expect(dialog.getByRole("textbox")).toHaveCount(2);
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(dialog).toBeInViewport({ ratio: 1 });
    expect(await card.evaluate((e) => e.clientHeight)).toBe(height);
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(start).toBeFocused();
    for (const background of zCardBackground.options) {
      tree.background = background;
      await page.reload();
      const art = card.locator("[data-artwork]");
      if (background === "blank") {
        await expect(art).toHaveCount(0);
        continue;
      }
      for (const width of [390, 1440, 1920]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(art).toBeVisible();
        const divider = page.getByRole("slider", { name: "Explorer width" });
        for (const key of width === 1440 ? ["Home", "End"] : [""]) {
          if (key) await divider.press(key);
          const ratio = await art.evaluate((el) => el.clientWidth / el.clientHeight);
          expect(Math.abs(ratio - 2.5)).toBeLessThan(0.03);
        }
      }
    }
  });
});

test("feature separates delivery work from its rules and restores the inspected row", async ({
  page,
}) => {
  const tree = backlog();
  tree.features[0] = { ...checkout, rules: "Reserve portions" };
  tree.pbis[0].stage = "in_review";
  tree.pbis[2].stage = "cancelled";
  await open(page, tree, "#product/feature/" + checkout.id);
  const scope = page.getByRole("region", { name: "Delivery work" });
  await expect(scope.getByText("In review")).toBeVisible();
  await expect(scope.getByText("Cancelled")).toBeVisible();
  await expect(scope.getByText("Address")).toHaveCount(0);
  await expect(page.getByText("Reserve portions")).toBeVisible();
  const card = scope.getByRole("button", { name: "Card", exact: true });
  await card.press("Enter");
  await page.getByRole("dialog", { name: "Card" }).press("Escape");
  await expect(card).toBeFocused();
  await card.click();
  await page.getByRole("button", { name: "Open full PBI" }).click();
  await page.getByRole("button", { name: "Back to feature" }).click();
  await expect(card).toBeFocused();
  await scope.getByRole("link", { name: "View backlog" }).click();
  await expect(titles(page)).toHaveText(["Refund", "Card"]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(titles(page)).toHaveText(["Refund", "Card", "Invoice"]);
  await page.getByRole("button", { name: "Clear branch Checkout" }).click();
  await expect(titles(page)).toHaveCount(4);
});
test("empty release feature creates with its reviewed scope", async ({ page }) => {
  const { tree } = plan();
  await open(page, tree, "#" + second.id + "/feature/" + checkout.id);
  await expect(page.getByText("No delivery work in this release.")).toBeVisible();
  await page.getByRole("button", { name: "New PBI", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", { name: "Feature" })).toHaveValue(checkout.id);
  await expect(dialog.getByRole("combobox", { name: "Release" })).toHaveValue(second.id);
  await dialog.press("Escape");
  await expect(page.getByRole("button", { name: "New PBI", exact: true })).toBeFocused();
});

test("questions retain provenance and resolved context across navigation", async ({ page }) => {
  const tree = plan().tree;
  const state = await open(page, tree, "#product/epic/" + ordering.id);
  await expect(page.getByText("No recent activity.")).toBeVisible();
  const endpoint = "**/tree/notes";
  const id = crypto.randomUUID();
  const actor_id = crypto.randomUUID();
  await page.route(endpoint, (route) => {
    const body = zNewNote.parse(route.request().postDataJSON());
    expect(body).toEqual({ kind: "epic", id: ordering.id, text: "What time?" });
    tree.notes = [
      {
        id,
        actor_id,
        created_at: new Date().toISOString(),
        text: body.text,
        epic_id: ordering.id,
        feature_id: null,
        resolved_at: null,
        resolved_by: null,
      },
    ];
    return route.fulfill({ status: 204 });
  });
  await page.route(endpoint + "/" + id + "/resolution", (route) => {
    tree.notes = (tree.notes ?? []).map((n) => ({
      ...n,
      resolved_at: new Date().toISOString(),
      resolved_by: actor_id,
    }));
    return route.fulfill({ status: 204 });
  });
  await page.getByRole("button", { name: "Add question" }).press("Enter");
  const input = page.getByRole("textbox", { name: "Question" });
  await expect(input).toBeFocused();
  await input.fill("What time?");
  await page.getByRole("button", { name: "Save question" }).click();
  await page.getByRole("button", { name: "Resolve question" }).click();
  await expect(page.getByRole("button", { name: "Add question" })).toBeFocused();
  await page.getByRole("button", { name: /Resolved a question.*What time/ }).press("Enter");
  await expect(
    page.locator("details [tabindex='-1']").filter({ hasText: "What time?" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Resolved a question.*Ordering/ }).click();
  const entry = page.locator("details [tabindex='-1']").filter({ hasText: "What time?" });
  await expect(entry).toBeFocused();
  await expect(entry).toBeInViewport();
  state.role = "viewer";
  await page.reload();
  await expect(entry).toBeFocused();
  await expect(page.locator("details").getByText("What time?", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add question" })).toHaveCount(0);
});

test("feature decisions keep input after failure and never link to invisible activity", async ({
  page,
}) => {
  const tree = plan().tree;
  tree.activity = [
    {
      pbi_id: crypto.randomUUID(),
      task_id: null,
      result: "in_review",
      actor_id: crypto.randomUUID(),
      occurred_at: new Date().toISOString(),
    },
  ];
  await open(page, tree, "#product/feature/" + checkout.id);
  await expect(page.getByText("No recent activity.")).toBeVisible();
  await page.route("**/tree/notes", (route) => problem(route, 503, "agent_unavailable"));
  await page.getByRole("button", { name: "Record decision" }).click();
  const input = page.getByRole("textbox", { name: "Decision" });
  await input.fill("Reserve now");
  await page.getByRole("button", { name: "Save decision" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(input).toHaveValue("Reserve now");
  await input.press("Escape");
  await expect(page.getByRole("button", { name: "Record decision" })).toBeFocused();
});

test("board inspector leads with the authorised action and restores the card", async ({ page }) => {
  const tree = sprintTree();
  const item = tree.pbis[0];
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] };
  tree.sprints = [sprint];
  let version = 0;
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) => {
    if (route.request().method() === "POST") {
      version++;
      item.stage = version === 1 ? "ready" : "in_progress";
    }
    return route.fulfill({
      json: {
        version,
        spec_revision: 0,
        parent: {
          stage: item.stage ?? "draft",
          task_id: null,
          actions: [["ready", "start", "submit_non_code"][version]],
        },
        tasks: [],
        history: [],
      },
    });
  });
  const source = "?view=sprint&sprint=" + sprint.id + "&board=true";
  await open(page, tree, source);
  const trigger = page.getByRole("button", { name: "Inspect Card", exact: true });
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name: item.name, exact: true });
  await expect(panel.getByRole("button", { name: "Mark ready" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Start work" })).toHaveCount(0);
  await expect(panel.getByText("Checkout", { exact: true })).toBeVisible();
  await expect(panel.getByText("No acceptance criteria yet.")).toBeVisible();
  for (const action of ["Mark ready", "Start work"]) {
    await panel.getByRole("button", { name: action, exact: true }).click();
    await panel.getByRole("button", { name: "Confirm · " + action }).click();
  }
  await expect(panel.getByRole("button", { name: "Submit non-code evidence" })).toBeVisible();
  await expect(trigger.locator("..").locator("..")).toContainText("In progress");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await panel.getByRole("button", { name: "Open full PBI", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: item.name })).toBeVisible();
  await page.goBack();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole("button", { name: "Show individual tasks" })).toBeVisible();
});

test("full PBI separates saved content from delivery evidence and protects reviewed work", async ({
  page,
}) => {
  const { tree, item, link } = plan();
  item.stage = "implemented";
  const draft = {
    ...emptySpecification(),
    revision: 4,
    goal: "Reserve stock only once",
    rules: "One order per basket",
    criteria: [{ id: crypto.randomUUID(), text: "Only one pickup number" }],
  };
  const task = {
    id: crypto.randomUUID(),
    name: "Replay concurrent orders",
    change: "",
    limits: "",
    criterion_ids: [],
  };
  const event = {
    version: 1,
    task_id: task.id,
    action: "submit_non_code",
    actor_id: crypto.randomUUID(),
    occurred_at: new Date().toISOString(),
    previous: "in_progress",
    result: "in_review",
    parent_before: "in_progress",
    parent_after: "in_review",
    reason: "Checked two simultaneous orders",
    spec_revision: 3,
    policy_revision: 2,
  };
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 1,
        spec_revision: 4,
        parent: { task_id: null, stage: "implemented", actions: [] },
        tasks: [],
        history: [event],
      },
    }),
  );
  draft.tasks = [task];
  tree.tasks = [{ id: task.id, pbi_id: item.id, name: task.name, stage: "completed" }];
  await open(page, tree, link("product"), draft);
  const content = page.getByRole("region", { name: "Product content" });
  const evidence = content.getByRole("region", { name: "Delivery evidence" });
  await expect(evidence).toContainText("Latest event · Revision 3");
  await expect(evidence).toContainText("Checked two simultaneous orders");
  await expect(evidence).toContainText("Policy 2");
  await expect(evidence.getByRole("listitem")).toContainText(task.name);
  await expect(evidence).toContainText("Earlier revision");
  await expect(content.getByText("Saved · Revision 4")).toBeVisible();
  await expect(content.getByRole("button", { name: "Edit specification" })).toHaveCount(0);
  await expect(content.getByRole("button", { name: "Add task", exact: true })).toHaveCount(0);
  await expect(content.getByRole("checkbox")).toHaveCount(0);
  const text = await content.innerText();
  expect(text.indexOf(draft.goal)).toBeGreaterThan(-1);
  expect(text.indexOf("Only one pickup number")).toBeGreaterThan(text.indexOf(draft.goal));
  expect(text.indexOf(draft.rules)).toBeGreaterThan(text.indexOf(task.name));
});

test("the inspector protects goal edits while a work decision is open", async ({ page }) => {
  const { tree, item } = plan();
  item.stage = "in_progress";
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 2,
        spec_revision: 0,
        parent: { stage: "in_progress", task_id: null, actions: ["submit_non_code"] },
        tasks: [],
        history: [],
      },
    }),
  );
  await open(page, tree, "?view=backlog");
  await titles(page).getByRole("button", { name: item.name }).click();
  const panel = page.getByRole("dialog", { name: item.name });
  await panel.getByRole("button", { name: "Submit non-code evidence" }).click();
  await panel.getByRole("textbox", { name: /Non-code deliverable/ }).fill("Manual check");
  const submit = panel.getByRole("button", { name: /Confirm · Submit/ });
  await expect(submit).toBeEnabled();
  await panel.getByRole("button", { name: "Edit goal" }).click();
  await panel.getByRole("textbox", { name: "Goal", exact: true }).fill("Protect this change");
  await expect(submit).toBeDisabled();
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(submit).toBeEnabled();
});

test("cancelled tasks allow changes to an unreviewed specification", async ({ page }) => {
  const { tree, item, link } = plan();
  item.stage = "in_progress";
  const task = { id: crypto.randomUUID(), name: "Retire experiment" };
  tree.tasks = [{ ...task, pbi_id: item.id, stage: "cancelled" }];
  await open(page, tree, link("product"), {
    ...emptySpecification(),
    tasks: [{ ...task, limits: "", change: "", criterion_ids: [] }],
  });
  const content = page.getByRole("region", { name: "Product content" });
  await content.getByRole("button", { name: "Edit specification" }).click({ timeout: 3500 });
  await expect(content.getByRole("textbox", { name: "Goal", exact: true })).toBeVisible();
});

test("task coverage follows stable criterion IDs after a revision", async ({ page }) => {
  const { draft, tree, item } = await specificationFixture(page);
  const task = {
    id: crypto.randomUUID(),
    name: "Count portions",
    change: "Reserve the last portion",
    limits: "Leave the order unchanged",
    criterion_ids: new Array<string>(),
  };
  draft.goal = "Protect the last meal";
  draft.criteria = ["Do not oversell", "Keep the basket"].map((text) => ({
    id: crypto.randomUUID(),
    text,
  }));
  draft.tasks = [task];
  tree.tasks = [{ pbi_id: item.id, id: task.id, name: task.name, stage: "todo" }];
  await page.reload();
  const content = page.getByRole("region", { name: "Product content" });
  const button = (name: string) => content.getByRole("button", { name, exact: true });
  await expect(content.getByText("No linked task", { exact: true })).toHaveCount(2);
  await expect(content.getByText("No criteria linked")).toBeVisible();
  await button(task.name).click();
  await expect(content.getByText("No criteria linked")).toBeVisible();
  await expect(content.getByText(task.change)).toBeVisible();
  await expect(content.getByText(task.limits)).toBeVisible();
  await button("Edit task").click();
  await content.getByRole("checkbox").nth(1).check();
  await content.getByRole("checkbox").nth(0).check();
  await button("Save task").click();
  await expect(content.getByText("Keep the basket")).toBeVisible();
  expect(draft.tasks[0].criterion_ids).toEqual([draft.criteria[1].id, draft.criteria[0].id]);
  await button("Back to PBI · Invoice").click();
  await expect(content.getByText("1 linked task", { exact: true })).toHaveCount(2);
  await button("Edit specification").click();
  await button("Add criterion").click();
  await content.getByRole("textbox", { name: "AC3", exact: true }).fill("Notify the kitchen");
  await button("Save specification").click();
  await expect(content.getByText("No linked task", { exact: true })).toHaveCount(1);
  await page.reload();
  await button(task.name).click();
  await expect(content.getByText("Notify the kitchen")).toHaveCount(0);
  await expect(content.getByText("Do not oversell")).toBeVisible();
  await expect(content.getByText("Keep the basket")).toBeVisible();
});

test("a task blocker is visible across views until resolved without changing status", async ({
  page,
}) => {
  const { tree, item } = plan();
  const task = { name: "Show replacement options", id: crypto.randomUUID() };
  tree.tasks = [{ ...task, pbi_id: item.id, stage: "todo" }];
  const draft = {
    ...emptySpecification(),
    tasks: [{ ...task, limits: "", change: "", criterion_ids: [] }],
  };
  const path = "**/tree/pbis/" + item.id + "/tasks/" + task.id + "/blockers";
  const actor = crypto.randomUUID();
  const reason = "Waiting for substitutions";
  const proof = "Kitchen supplied a list";
  let attempts = 0;
  await page.route(path, (route) => {
    expect(route.request().postDataJSON()).toEqual({ text: reason });
    if (++attempts === 1) return problem(route, 409, "execution_changed");
    tree.blockers = [
      {
        id: crypto.randomUUID(),
        actor_id: actor,
        task_id: task.id,
        text: reason,
        created_at: new Date().toISOString(),
        resolved_by: null,
        resolved_at: null,
        resolution: null,
      },
    ];
    return route.fulfill({ status: 204 });
  });
  await page.route(path + "/*/resolution", (route) => {
    expect(route.request().postDataJSON()).toEqual({ text: proof });
    tree.blockers = tree.blockers?.map((b) => ({
      ...b,
      resolved_by: actor,
      resolved_at: new Date().toISOString(),
      resolution: proof,
    }));
    return route.fulfill({ status: 204 });
  });
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: 0,
        missing_for_start: ["criteria", "estimate"],
        parent: { stage: "draft", task_id: null, actions: [] },
        tasks: [{ task_id: task.id, stage: "todo", actions: [] }],
        history: [],
      },
    }),
  );
  const state = await open(page, tree, "#product/task/" + task.id, draft);
  const content = page.getByRole("region", { name: "Product content" });
  const button = (name: string) => content.getByRole("button", { name, exact: true });
  await expect(content.getByText(/ready PBI · acceptance criteria · estimate/)).toBeVisible();
  await expect(content.getByRole("link", { name: "View PBI requirements" })).toHaveAttribute(
    "href",
    new RegExp("pbi/" + item.id),
  );
  await expect(button("Start work")).toHaveCount(0);
  await button("Report blocker").click();
  const text = content.getByRole("textbox", { name: "Blocker", exact: true });
  await text.fill(reason);
  await button("Save blocker").click();
  await expect(content.getByText(/Could not save this blocker/)).toBeVisible();
  await expect(text).toHaveValue(reason);
  await button("Save blocker").click();
  await expect(button("Resolve")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const attention = content.getByRole("region", { name: "Needs attention" });
  await expect(attention.getByText(reason, { exact: true })).toBeVisible();
  await attention.getByRole("button", { name: new RegExp(task.name) }).press("Enter");
  await button("Back to PBI · Invoice").click();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await titles(page).getByRole("button", { name: item.name }).click();
  const panel = page.getByRole("dialog", { name: item.name });
  await expect(panel.getByText("Blocked", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Open blocked task " + task.name }).click();
  await button("Resolve").click();
  await content.getByRole("textbox", { name: "Resolution", exact: true }).fill(proof);
  await button("Save resolution").click();
  await expect(button("Resolve")).toHaveCount(0);
  await expect(content.getByText(proof)).toBeVisible();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(attention).toBeVisible();
  await expect(attention.getByText(reason)).toHaveCount(0);
  state.role = "viewer";
  await page.goBack();
  await page.reload();
  await expect(content.getByText(proof)).toBeVisible();
  await expect(button("Report blocker")).toHaveCount(0);
});

test("saved versions stay read-only and show execution evidence against the right revision", async ({
  page,
}) => {
  const { tree, item, link } = plan();
  item.stage = "in_progress";
  const current = { ...emptySpecification(), revision: 4, goal: "Current pickup policy" };
  const actor = crypto.randomUUID();
  const at = new Date().toISOString();
  const versions = "**/tree/pbis/" + item.id + "/specification/versions";
  await page.route(versions, (r) =>
    r.fulfill({ json: [4, 3].map((revision) => ({ revision, actor_id: actor, saved_at: at })) }),
  );
  let reads = 0;
  await page.route(versions + "/4", (r) => r.fulfill({ json: current }));
  await page.route(versions + "/3", (r) =>
    ++reads === 1
      ? problem(r, 409, "specification_changed")
      : r.fulfill({ json: { ...current, revision: 3, goal: "Old pickup policy" } }),
  );
  await page.route("**/tree/pbis/" + item.id + "/execution", (r) =>
    r.fulfill({
      json: {
        version: 1,
        spec_revision: 4,
        parent: { task_id: null, actions: [], stage: "in_progress" },
        tasks: [],
        history: [
          {
            version: 1,
            task_id: null,
            action: "start",
            actor_id: actor,
            occurred_at: at,
            previous: "ready",
            result: "in_progress",
            parent_before: "ready",
            parent_after: "in_progress",
            reason: "Check pickup",
            spec_revision: 3,
            policy_revision: 1,
          },
        ],
      },
    }),
  );
  const state = await open(page, tree, link("product"), current);
  const versionsButton = page.getByRole("button", { name: "Version history" });
  await versionsButton.click();
  const dialog = page.getByRole("dialog", { name: "Version history" });
  await expect(dialog.getByText("Current pickup policy")).toBeVisible();
  await expect(dialog).toContainText("Earlier versions were not recorded");
  await dialog.getByRole("combobox").selectOption("3");
  await dialog.getByRole("button", { name: "Retry version" }).click();
  await expect(dialog.getByText("Old pickup policy")).toBeVisible();
  await expect(dialog).toContainText("Check pickup");
  await expect(dialog).toContainText(actor.slice(-8));
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(versionsButton).toBeFocused();
  await expect(page.getByText("Current pickup policy", { exact: true })).toBeVisible();
  state.role = "viewer";
  await page.reload();
  await versionsButton.click();
  await dialog.getByRole("combobox").selectOption("3");
  await expect(dialog.getByText("Old pickup policy")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Edit|Save/ })).toHaveCount(0);
});

test("Inbox keeps ideas separate, records changes and restricts recovery", async ({ page }) => {
  const tree: TreeSnapshot = backlog();
  const state = await open(page, tree, "?view=backlog");
  const history: Idea[] = [];
  const id = crypto.randomUUID();
  const endpoint = "**/api" + url + "/tree/ideas";
  await page.route(endpoint, (route) => {
    const body = zIdeaInput.parse(route.request().postDataJSON());
    history.push({
      id,
      title: body.title,
      context: body.context,
      source: body.source,
      revision: 1,
      action: "capture",
      created_at: new Date().toISOString(),
      actor_id: id,
      author_id: id,
    });
    tree.ideas = [history[0]];
    return route.fulfill({ status: 201, json: history[0] });
  });
  await page.route(endpoint + "/" + id, (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: history });
    const body = zEditIdea.or(zArchiveIdea).parse(route.request().postDataJSON());
    expect(body.revision).toBe(history[0].revision);
    history.unshift({ ...history[0], ...body, action: body.kind, revision: body.revision + 1 });
    tree.ideas = [history[0]];
    return route.fulfill({ json: history[0] });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page
    .getByRole("region", { name: "Product content" })
    .getByRole("link", { name: /Inbox 0/ })
    .click();
  await expect(page.getByText(/No ideas to consider/)).toBeVisible();
  await button("Capture idea").press("Enter");
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.keyboard.type("Repeat a previous order");
  await button("Save idea").click();
  await page.getByRole("button", { name: /^Repeat a previous order/ }).click();
  await button("Edit idea").click();
  await page.getByLabel("Source (optional)").fill("Interview");
  await button("Save idea").click();
  const row = page.getByRole("button", { name: /Repeat a previous order.*Interview/ });
  await row.click();
  await button("Archive").click();
  await expect(page.getByText(/No ideas to consider/)).toBeVisible();
  await button("Archived ideas").click();
  await row.click();
  await button("Restore").click();
  await button("Back to Inbox").click();
  await expect(row).toBeVisible();
  await page.reload();
  await expect(row).toBeVisible();
  await expect(button("Refine Repeat a previous order")).toBeEnabled();
  state.role = "viewer";
  await page.reload();
  await row.click();
  await expect(page.getByText("History", { exact: true })).toBeVisible();
  await expect(button("Edit idea")).toHaveCount(0);
  await expect(button("Archive")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(button("Capture idea")).toHaveCount(0);
  await expect(button("Archived ideas")).toHaveCount(0);
});

test("refinement can be cancelled and retried without modifying an existing PBI", async ({
  page,
}) => {
  const tree: TreeSnapshot = backlog();
  const id = crypto.randomUUID();
  const idea: Idea = {
    id,
    author_id: id,
    actor_id: id,
    title: "Let teammates order together",
    source: "Interview",
    context: "One pickup",
    action: "capture",
    created_at: new Date().toISOString(),
    revision: 1,
  };
  tree.ideas = [idea];
  const before = structuredClone(tree.pbis);
  const state = await open(page, tree, "?view=inbox");
  const start = page.getByRole("button", { name: "Refine " + idea.title });
  const dialog = page.getByRole("dialog", { name: "Refine idea" });
  const submit = dialog.getByRole("button", { name: "Refine", exact: true });
  let writes = 0;
  await page.route("**/tree/ideas/" + id + "/refinement", (route) => {
    const body = zRefineIdeaBody.parse(route.request().postDataJSON());
    expect(body).toEqual({ kind: "link", revision: 1, pbi_id: tree.pbis[0].id });
    if (++writes === 1) return route.abort();
    const row: Idea = { ...idea, revision: 2, action: "refine", pbi_id: tree.pbis[0].id };
    tree.ideas = [row];
    return route.fulfill({ json: row });
  });
  await start.press("Enter");
  await expect(submit).toBeDisabled();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("+ New feature").click();
  await page.getByLabel("New feature name").fill("Group pickup");
  await button("+ New epic").click();
  await page.getByLabel("New epic name").fill("Team ordering");
  await button("Create epic").click();
  await button("Create feature").click();
  await expect(
    dialog.getByRole("combobox", { name: "Feature" }).locator("option:checked"),
  ).toContainText("Team ordering / Group pickup");
  await expect(submit).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(writes).toBe(0);
  expect(tree.features.at(-1)?.name).toBe("Group pickup");
  await start.click();
  await dialog.getByRole("combobox", { name: "Outcome" }).selectOption("link");
  await dialog.getByRole("combobox", { name: "Existing PBI" }).selectOption(tree.pbis[0].id);
  await submit.click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open PBI · " + tree.pbis[0].name })).toBeVisible();
  expect(writes).toBe(2);
  expect(tree.pbis).toEqual(before);
  state.role = "viewer";
  await page.reload();
  await expect(start).toHaveCount(0);
  await page.getByRole("button", { name: "Open PBI · " + tree.pbis[0].name }).click();
  await expect(page).toHaveURL(new RegExp(tree.pbis[0].id + "$"));
  const bookmark = page.url();
  await page.reload();
  await expect(page.getByRole("heading", { name: tree.pbis[0].name, exact: true })).toBeVisible();
  await expect(page).toHaveURL(bookmark);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Open PBI · " + tree.pbis[0].name })).toBeVisible();
  await expect(start).toHaveCount(0);
  expect(writes).toBe(2);
});

test("backlog planning gaps exclude cancelled and done work and keep counts separate", async ({
  page,
}) => {
  const tree = backlog();
  tree.pbis[0].estimate_minutes = 15;
  tree.pbis[1].stage = "cancelled";
  tree.pbis[2].stage = "done";
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [tree.pbis[3].id] }];
  await open(page, tree, "?view=backlog#product");
  const group = page.getByRole("group", { name: "Backlog filters" });
  const filter = (name: string) => group.getByRole("button", { name, exact: true });
  await expect(filter("Open")).toHaveAttribute("aria-pressed", "true");
  await expect(filter("Open")).toContainText("2");
  await expect(filter("All")).toContainText("4");
  await filter("No release").click();
  await expect(titles(page)).toHaveText(["Refund"]);
  await filter("No sprint").click();
  await expect(titles(page)).toHaveText(["Card"]);
  await filter("No estimate").click();
  await expect(titles(page)).toHaveText(["Refund"]);
  await filter("All").click();
  await expect(titles(page)).toHaveText(["Refund", "Card", "Address", "Invoice"]);
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await expect(list.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(list.getByText("Done", { exact: true })).toBeVisible();
});

test("scoped backlog preserves the chosen sprint and list mode through inspection, planning and Back", async ({
  page,
}) => {
  const tree = sprintTree();
  const selected = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [tree.pbis[1].id] };
  tree.sprints = [{ id: crypto.randomUUID(), name: "Earlier", pbi_ids: [] }, selected];
  const hash = "#product/feature/" + checkout.id;
  await open(page, tree, "?sprint=" + selected.id + "&board=false" + hash);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page
    .getByRole("region", { name: "Delivery work" })
    .getByRole("link", { name: "View backlog" })
    .click();
  const chip = button("Clear branch Checkout");
  await expect(chip).toBeVisible();
  await expect(titles(page)).toHaveText(["Refund", "Card", "Invoice"]);
  await expect(page.getByRole("list", { name: "Prioritized PBIs" })).toContainText(
    "Product rank 4",
  );
  await titles(page).getByRole("button", { name: "Card", exact: true }).click();
  await button("Open full PBI").click();
  await button("Back to backlog").click();
  await expect(chip).toBeVisible();
  await button("Plan sprint").click();
  await expect(button("Planning")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("1 sprint PBI outside this selection.")).toBeVisible();
  await expect(button("Show whole product")).toHaveCount(0);
  await chip.press("Enter");
  await expect(button("Remove Address from Delivery")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(selected.id));
  await expect(page).toHaveURL(/board=false/);
  await page.goBack();
  await expect(chip).toBeVisible();
  await expect(page.getByText("1 sprint PBI outside this selection.")).toBeVisible();
  await expect(button("Planning")).toHaveAttribute("aria-pressed", "true");
});

test("sprint planning keeps legacy membership, validates dates and starts explicitly", async ({
  page,
}) => {
  const tree = sprintTree();
  const earlier = { id: crypto.randomUUID(), name: "Earlier", pbi_ids: [] };
  const delivery = { id: crypto.randomUUID(), name: "Delivery week", pbi_ids: [tree.pbis[0].id] };
  tree.sprints = [earlier, delivery];
  const state = await open(page, tree, "?view=sprint&sprint=" + delivery.id);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  let writes = 0;
  await page.route("**/tree/sprints/" + delivery.id, (route) => {
    const body = zUpdateSprintBody.parse(route.request().postDataJSON());
    expect(body.version).toBe(writes);
    writes++;
    if (body.kind === "start") Object.assign(delivery, { state: "active", version: writes });
    else if (body.kind === "edit")
      Object.assign(delivery, {
        goal: body.goal,
        start_date: body.start_date,
        end_date: body.end_date,
        capacity_minutes: body.capacity_minutes,
        version: writes,
      });
    return route.fulfill({ status: 204 });
  });
  await expect(page.getByText(/No dates · No capacity set/)).toBeVisible();
  await button("Edit plan").press("Enter");
  await page.getByLabel("Sprint goal").fill("Finish checkout");
  await page.getByLabel("Start date").fill("2026-12-10");
  await page.getByLabel("End date").fill("2026-12-09");
  await expect(button("Save plan")).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("End date");
  await page.getByLabel("End date").fill("2026-12-22");
  await page.getByLabel("Capacity (minutes)").fill("900");
  await button("Save plan").click();
  await expect(page.getByText("Finish checkout", { exact: true })).toBeVisible();
  expect(writes).toBe(1);
  page.once("dialog", (d) => d.dismiss());
  await button("Start sprint").click();
  expect(writes).toBe(1);
  page.once("dialog", (d) => d.accept());
  await button("Start sprint").click();
  await expect(button("Start sprint")).toHaveCount(0);
  await page.goto(url + "?view=sprint");
  await expect(page.getByRole("combobox", { name: "Selected sprint" })).toHaveValue(delivery.id);
  await button("Planning").click();
  await expect(button("Remove Card from Delivery week")).toBeVisible();
  await page.getByRole("combobox", { name: "Selected sprint" }).selectOption(earlier.id);
  await expect(page.getByText("Delivery week is active")).toBeVisible();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Selected sprint" })).toHaveValue(earlier.id);
  await expect(button("Edit plan")).toHaveCount(0);
  await expect(button("Start sprint")).toHaveCount(0);
  expect(writes).toBe(2);
});

test("close reviews all outcomes, rejects a stale preview and keeps history on reload", async ({
  page,
}) => {
  const tree = sprintTree();
  const [a, b, c] = tree.pbis;
  a.stage = "done";
  b.stage = "cancelled";
  c.stage = "implemented";
  const current = {
    id: crypto.randomUUID(),
    name: "Delivery",
    state: "active" as const,
    version: 1,
    pbi_ids: [a.id, b.id, c.id],
  };
  const next = {
    id: crypto.randomUUID(),
    name: "Follow-up",
    state: "planned" as const,
    version: 3,
    pbi_ids: new Array<string>(),
  };
  tree.sprints = [current, next];
  let writes = 0;
  await page.route("**/tree/sprints/" + current.id, (r) => {
    const body = zUpdateSprintBody.parse(r.request().postDataJSON());
    if (body.kind !== "close") throw new Error("Expected closure");
    expect(body.items.map((i) => i.stage)).toEqual(["done", "cancelled", "implemented"]);
    expect(body.destination_version).toBe(3);
    expect(body.destination_id).toBe(next.id);
    if (++writes === 1) return problem(r, 409, "sprint_changed");
    Object.assign(current, {
      state: "closed",
      pbi_ids: [a.id, b.id],
      closure: {
        closed_by: crypto.randomUUID(),
        closed_at: new Date().toISOString(),
        items: body.items,
        destination_id: next.id,
        destination_name: next.name,
      },
    });
    next.pbi_ids.push(c.id);
    return r.fulfill({ status: 204 });
  });
  await open(page, tree, "?view=sprint&sprint=" + current.id);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  for (const attempt of [1, 2]) {
    await button("Close sprint").press("Enter");
    const dialog = page.getByRole("dialog", { name: "Close sprint" });
    await expect(dialog).toContainText("1 done · 1 unfinished · 1 cancelled");
    await dialog.getByLabel("Move unfinished work to").selectOption(next.id);
    await button("Confirm closure").click();
    if (attempt === 1) {
      await expect(dialog.getByText(/Could not update this sprint/)).toBeVisible();
      await button("Cancel").click();
    }
  }
  await expect(page.getByRole("heading", { name: "Delivery · Closed" })).toBeVisible();
  c.name = "New name";
  await page.reload();
  const history = page.getByRole("region", { name: "Sprint history" });
  await expect(history).toContainText("Carried to Follow-up");
  await expect(history).not.toContainText("New name");
  await expect(button("Close sprint")).toHaveCount(0);
  await expect(button("Planning")).toHaveCount(0);
  expect(writes).toBe(2);
});

test("release promise survives conflicts and reload without changing scope", async ({ page }) => {
  const { tree } = plan();
  tree.releases = structuredClone(tree.releases);
  const original = structuredClone(tree.pbis);
  let writes = 0;
  await page.route("**/tree/releases/" + first.id, (r) => {
    const body = zUpdateReleaseBody.parse(r.request().postDataJSON());
    expect(body).toEqual({ version: 0, promise: "Deliver checkout", target_date: "2020-12-01" });
    if (++writes === 1) return problem(r, 409, "description_changed");
    Object.assign(tree.releases[0], { ...body, version: 1 });
    return r.fulfill({ status: 204 });
  });
  const state = await open(page, tree, "?view=releases#product");
  const card = page.getByRole("region", { name: first.name, exact: true });
  await expect(card).toContainText("No target date");
  await card.getByRole("button", { name: "Edit promise" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit release promise" });
  const text = dialog.getByLabel("Delivery promise");
  await text.fill("Deliver checkout");
  await dialog.getByLabel("Target date").fill("2020-12-01");
  const save = dialog.getByRole("button", { name: "Save promise" });
  await save.click();
  await expect(dialog.getByRole("alert").filter({ hasText: /description changed/ })).toBeVisible();
  await expect(text).toHaveValue("Deliver checkout");
  await save.click();
  await expect(card).toContainText("Overdue · 2020-12-01");
  await card.getByRole("button", { name: "View scope" }).click();
  await expect(page.getByText("Deliver checkout", { exact: true })).toBeVisible();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByText("Deliver checkout", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit promise" })).toHaveCount(0);
  expect(tree.pbis).toEqual(original);
});

test("release readiness keeps decisions separate from planning across filters", async ({
  page,
}) => {
  const { tree } = plan();
  tree.pbis[0].stage = "implemented";
  tree.pbis[1].stage = "approved_for_release";
  tree.pbis[2].stage = "cancelled";
  const other = { ...checkout, id: crypto.randomUUID(), name: "Delivery" };
  tree.features = [checkout, other];
  tree.pbis[1].feature_id = other.id;
  const scope = "?view=releases#" + first.id + "/feature/" + checkout.id;
  await open(page, tree, scope);
  const summary = page.getByRole("region", { name: "Whole release" });
  await expect(summary).toContainText("1 awaiting approval · 1 approved or done");
  await expect(summary).toContainText("Planning only · 1 outside a sprint");
  await expect(summary).toContainText("Acceptance unavailable");
  const list = page.getByRole("list", { name: "Release PBIs" });
  await expect(list).toContainText("Implemented");
  await expect(page.getByRole("heading", { name: "Cancelled · 1" })).toBeVisible();
  const opener = list.getByRole("button", { name: "Card", exact: true });
  await opener.press("Enter");
  await expect(page.getByRole("dialog", { name: "Card" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(page).toHaveURL(url + scope);
  await summary.getByRole("button", { name: "Review full scope" }).click();
  await expect(page.getByRole("list", { name: "Approved or done", exact: true })).toContainText(
    "Cash",
  );
  await page.getByRole("button", { name: second.name + " · 0" }).click();
  await expect(summary).toContainText("No active scope to accept");
});

async function verifyPublication(page: Page, release: TreeSnapshot["releases"][number]) {
  const history = page.getByRole("region", { name: "Publication history" });
  await expect(history).toContainText("Provider confirmation is unavailable");
  release.publication = [];
  for (const [state, label] of [
    ["awaiting", "Awaiting confirmation"],
    ["failed", "Publication failed"],
    ["confirmed", "Publication confirmed"],
  ] as const) {
    release.publication.push({
      sequence: release.publication.length + 1,
      event_id: crypto.randomUUID(),
      source: "Fixture provider",
      state,
      occurred_at: new Date().toISOString(),
    });
    await page.reload();
    await expect(history.getByRole("heading", { name: label })).toBeVisible();
    await expect(history.getByRole("listitem")).toHaveCount(release.publication.length);
    await expect(history).toContainText("Fixture provider");
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);
  }
  await page.getByText("Approved scope", { exact: true }).press("Enter");
  await expect(page.getByText("Specification 2 · Execution 5").first()).toBeVisible();
  await expect(history).toContainText("rollback evidence unavailable");
  await expect(page.getByText("Published " + release.name, { exact: true })).toBeVisible();
  await expect(page.getByText("Draft " + release.name, { exact: true })).toHaveCount(0);
}

test("release acceptance requires an exact owner confirmation and preserves locked scope", async ({
  page,
}) => {
  const { tree } = plan();
  tree.releases = structuredClone(tree.releases);
  const [release] = tree.releases;
  for (const p of tree.pbis) p.stage = "approved_for_release";
  const owner = crypto.randomUUID();
  const review = {
    policy_revision: 1,
    evidence_id: crypto.randomUUID(),
    candidate: {
      product_id: crypto.randomUUID(),
      release: { id: release.id, name: release.name },
      promise: null,
      target_date: null,
      version: 0,
      epics: [ordering],
      features: [checkout],
      items: tree.pbis.map((p) => ({
        id: p.id,
        name: p.name,
        feature_id: p.feature_id,
        revision: 2,
        execution_version: 5,
      })),
    },
  };
  let writes = 0;
  await page.route("**/tree/releases/*/acceptance", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { review, accepted: null } });
    expect(route.request().postDataJSON()).toEqual({
      ...review,
      candidate: {
        ...review.candidate,
        epics: [{ id: ordering.id, name: ordering.name }],
        features: [{ id: checkout.id, name: checkout.name, epic_id: ordering.id }],
      },
    });
    if (++writes === 1) return problem(route, 409, "release_blocked");
    release.accepted = {
      ...review,
      actor_id: owner,
      owners: [owner],
      accepted_at: new Date().toISOString(),
    };
    return route.fulfill({ status: 204 });
  });
  const state = await open(page, tree, "?view=releases#" + first.id);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Review acceptance").press("Enter");
  const dialog = page.getByRole("dialog", { name: "Accept release" });
  await expect(dialog).toContainText("3 PBIs");
  await button("Accept release").click();
  await expect(dialog.getByRole("alert")).toContainText("verification changed");
  await button("Cancel").click();
  await button("Review acceptance").click();
  await button("Accept release").click();
  await expect(
    page.getByRole("heading", { name: "Publication unconfirmed", exact: true }),
  ).toBeVisible();
  await expect(button("Edit promise")).toHaveCount(0);
  state.role = "viewer";
  await page.reload();
  await page.getByText("Approved scope", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Whole release" })).toContainText(
    review.evidence_id,
  );
  await expect(button("Review acceptance")).toHaveCount(0);
  await verifyPublication(page, release);
  expect(writes).toBe(2);
});

test("long sprint names keep planning and board controls usable across System themes", async ({
  page,
}) => {
  const tree = sprintTree();
  const sprint = {
    id: crypto.randomUUID(),
    name: "Delivery".repeat(12),
    pbi_ids: [tree.pbis[0].id],
  };
  tree.sprints = [sprint];
  tree.pbis[0].name = "Reserve".repeat(14);
  tree.pbis[1].name = "Reminder".repeat(12);
  await page.setViewportSize({ width: 320, height: 740 });
  await open(page, tree, "?view=sprint&planning=true&sprint=" + sprint.id);
  const content = page.getByRole("region", { name: "Product content" });
  const search = page.getByRole("searchbox", { name: "Find candidates" });
  await expect(search).toBeVisible();
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: width === 768 ? "dark" : "light" });
    await expect(page.locator("html")).toHaveCSS("color-scheme", width === 768 ? "dark" : "light");
    await search.focus();
    await expect(search).toBeFocused();
    await expect.poll(() => content.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const edit = content.getByRole("button", { name: "Edit plan", exact: true });
    await edit.scrollIntoViewIfNeeded();
    const before = await edit.boundingBox();
    await edit.hover();
    await expect(edit).toBeInViewport({ ratio: 1 });
    expect(await edit.boundingBox()).toEqual(before);
    await edit.press("Enter");
    const modal = page.getByRole("dialog", { name: "Edit sprint plan" });
    await expect(modal).toBeInViewport({ ratio: 1 });
    await expect(modal.getByLabel("Sprint goal")).toBeFocused();
    await modal.getByLabel("Start date").fill("2026-12-10");
    await modal.getByLabel("End date").fill("2026-12-09");
    await expect(modal.getByRole("alert")).toBeVisible();
    await expect(modal.getByRole("button", { name: "Save plan" })).toBeDisabled();
    expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    const board = content.getByRole("button", { name: "Board", exact: true });
    await board.press("Enter");
    await expect(content.getByRole("region", { name: "Sprint work" })).toBeVisible();
    await expect.poll(() => content.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await content.getByRole("button", { name: "Planning", exact: true }).press("Enter");
    await expect(search).toBeVisible();
  }
});

test("looks up a pull request from PBI actions and explains unavailable access", async ({
  page,
}) => {
  const tree = sprintTree();
  const item = tree.pbis[0];
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] }];
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: 0,
        parent: { stage: item.stage ?? "draft", task_id: null, actions: [] },
        tasks: [],
        history: [],
      },
    }),
  );
  let relationship: "implements" | "related" | null = null;
  await page.route("**/tree/pbis/" + item.id + "/pull-request/associations**", (route) => {
    if (route.request().method() === "PUT") {
      const body = zAssociationChange.parse(route.request().postDataJSON());
      expect(body.kind).toBe("related");
      relationship = "related";
      return route.fulfill({ status: 204 });
    }
    if (route.request().method() === "DELETE") {
      expect(zAssociationChange.parse(route.request().postDataJSON()).kind).toBe("related");
      relationship = null;
      return route.fulfill({ status: 204 });
    }
    const branch = new URL(route.request().url()).searchParams.get("branch");
    const work =
      relationship && (!branch || branch === "feature/checkout")
        ? [
            {
              pbi_id: item.id,
              pbi_name: item.name,
              task_id: null,
              task_name: null,
              kind: relationship,
            },
          ]
        : [];
    return route.fulfill({ json: { head_ref: "feature/checkout", work } });
  });
  let requests = 0;
  await page.route("**/tree/pbis/" + item.id + "/pull-request?*", (route) => {
    requests++;
    if (requests === 1)
      return route.fulfill({
        json: {
          provider: "github",
          title: "Fix checkout",
          state: "open",
          head_sha: "a".repeat(40),
          url: "https://github.com/acme/widget/pull/42",
        },
      });
    return problem(route, 503, "pull_request_provider_unavailable");
  });
  await open(page, tree);
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: item.name, exact: true }).click();
  await page.getByLabel("GitHub pull request URL").fill("https://github.com/acme/widget/pull/42");
  await page.getByRole("button", { name: "Look up pull request" }).click();
  await expect(page.getByRole("link", { name: "Fix checkout" })).toHaveAttribute(
    "href",
    "https://github.com/acme/widget/pull/42",
  );
  await page.getByLabel("Relationship").selectOption("related");
  await page.getByRole("button", { name: "Save link" }).click();
  await expect(page.getByRole("link", { name: item.name, exact: true })).toBeVisible();
  await page.getByLabel("Filter by head branch").fill("other");
  await expect(page.getByText("No linked work in this branch.")).toBeVisible();
  await page.getByLabel("Filter by head branch").clear();
  await page.getByRole("button", { name: "Remove link" }).click();
  await expect(page.getByText("No linked work in this branch.")).toBeVisible();
  await page.getByRole("button", { name: "Look up pull request" }).click();
  await expect(page.getByRole("alert")).toContainText("unavailable until a provider is connected");
  await expect(page.getByRole("link", { name: "Fix checkout" })).toHaveCount(0);
});

test("links and removes an existing branch from PBI actions", async ({ page }) => {
  const tree = sprintTree();
  const item = tree.pbis[0];
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] }];
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: 0,
        parent: { stage: item.stage ?? "draft", task_id: null, actions: [] },
        tasks: [],
        history: [],
      },
    }),
  );
  let linked = false;
  const head = "a".repeat(40);
  await page.route("**/tree/pbis/" + item.id + "/branch**", (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const body = zBranchChange.parse(request.postDataJSON());
      expect(body.head).toBe(head);
      expect(body.repository_id).toBe(31);
      linked = true;
      return route.fulfill({ status: 204 });
    }
    if (request.method() === "DELETE") {
      linked = false;
      return route.fulfill({ status: 204 });
    }
    if (new URL(request.url()).pathname.endsWith("/links"))
      return route.fulfill({ json: linked ? [{ ref: "feature/pay", verified_head: head }] : [] });
    return route.fulfill({
      json: {
        repository_id: 31,
        owner: "acme",
        repository: "widget",
        ref: "feature/pay",
        current_head: head,
        work: linked
          ? [
              {
                pbi_id: item.id,
                pbi_name: item.name,
                task_id: null,
                task_name: null,
                verified_head: head,
              },
            ]
          : [],
      },
    });
  });
  await open(page, tree);
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: item.name, exact: true }).click();
  await page.getByLabel("Branch name").fill("feature/pay");
  await page.getByRole("button", { name: "Look up branch" }).click();
  await expect(page.getByText("Current head · " + head)).toBeVisible();
  await page.getByRole("button", { name: "Link branch", exact: true }).click();
  await expect(page.getByRole("link", { name: item.name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove link", exact: true }).click();
  await expect(page.getByText("No linked work for this branch.")).toBeVisible();
});

type IntentScenario =
  | "success"
  | "stale"
  | "lost"
  | "unavailable"
  | "writer-unavailable"
  | "lost-recorded"
  | "never-reached";

async function openIntentScenario(page: Page, scenario: IntentScenario) {
  const tree = sprintTree();
  const item = tree.pbis[0];
  tree.sprints = [{ id: crypto.randomUUID(), name: "Delivery", pbi_ids: [item.id] }];
  const head = "a".repeat(40);
  let savedIntent: import("../src/api/generated/types.gen").IntentView | null = null;
  let savedOperation: import("../src/api/generated/types.gen").OperationView | null = null;
  let preflightCount = 0;
  let confirmations = 0;
  const createdIds: string[] = [];
  let statusReads = 0;
  await page.route("**/tree/pbis/" + item.id + "/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: 0,
        parent: { stage: item.stage ?? "draft", task_id: null, actions: [] },
        tasks: [],
        history: [],
      },
    }),
  );
  await page.route("**/tree/pbis/" + item.id + "/branch**", (route) => {
    if (scenario === "unavailable") return problem(route, 503, "pull_request_provider_unavailable");
    if (new URL(route.request().url()).pathname.endsWith("/links"))
      return route.fulfill({ json: [{ ref: "feature/pay", verified_head: head }] });
    return route.fulfill({
      json: {
        repository_id: 31,
        owner: "acme",
        repository: "widget",
        ref: "feature/pay",
        current_head: head,
        work: [
          {
            pbi_id: item.id,
            pbi_name: item.name,
            task_id: null,
            task_name: null,
            verified_head: head,
          },
        ],
      },
    });
  });
  await page.route("**/tree/pbis/" + item.id + "/pull-request/intents**", (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    if (request.method() === "POST" && endpoint.endsWith("/intents")) {
      const data = zIntentRequest.parse(request.postDataJSON());
      createdIds.push(data.id);
      savedIntent = {
        ...data,
        task_id: data.task_id ?? null,
        pbi_id: item.id,
        product_id: requestId,
        account_id: workspaceId,
        connection_revision: null,
        authorization_revision: null,
        state: "pending",
      };
      return route.fulfill({ json: savedIntent });
    }
    if (!savedIntent) return problem(route, 404, "workspace_resource_not_found");
    if (request.method() === "GET") {
      statusReads += 1;
      return route.fulfill({
        json: {
          intent: savedIntent,
          operation: savedOperation,
          creation_available: scenario !== "writer-unavailable",
        },
      });
    }
    if (endpoint.endsWith("/preflight")) {
      preflightCount += 1;
      const stale = scenario === "stale" && preflightCount > 1;
      if (stale) savedIntent = { ...savedIntent, state: "stale" };
      return route.fulfill({ json: { intent: savedIntent, result: stale ? "stale" : "ready" } });
    }
    if (endpoint.endsWith("/confirm")) {
      confirmations += 1;
      if (scenario === "never-reached") return route.abort("failed");
      savedOperation = {
        intent_id: savedIntent.id,
        state: scenario === "lost" ? "unknown" : "created",
        provider_id: scenario === "lost" ? null : 900,
        number: scenario === "lost" ? null : 42,
      };
      if (scenario === "lost" || scenario === "lost-recorded") return route.abort("failed");
      return route.fulfill({ json: savedOperation });
    }
    if (endpoint.endsWith("/reconcile")) {
      const selection = zSelection.parse(request.postDataJSON());
      if (selection.number !== 43) return problem(route, 409, "pull_request_operation_conflict");
      savedOperation = {
        intent_id: savedIntent.id,
        state: "reconciled",
        provider_id: 901,
        number: 43,
      };
      return route.fulfill({ json: savedOperation });
    }
    if (endpoint.endsWith("/cancel")) {
      savedIntent = { ...savedIntent, state: "canceled" };
      return route.fulfill({ json: savedIntent });
    }
    throw new Error("Unexpected intent request");
  });
  await open(page, tree);
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name: item.name, exact: true }).click();
  if (scenario !== "unavailable") {
    await page.getByLabel("Branch name").fill("feature/pay");
    await page.getByRole("button", { name: "Look up branch" }).click();
    await expect(page.getByLabel("Target base branch")).toBeVisible();
  }
  return {
    confirmations: () => confirmations,
    createdIds,
    statusReads: () => statusReads,
    workName: item.name,
  };
}

async function prepareIntent(page: Page) {
  await page.getByLabel("Target base branch").fill("main");
  await page.getByLabel("Relationship").last().selectOption("related");
  await page.getByLabel("Pull request title").fill("Review checkout");
  await page.getByLabel("Pull request body").fill("Reviewed details");
  await page.getByRole("button", { name: "Save proposal and preview" }).click();
  await expect(page.getByText(/Preflight ready/)).toBeVisible();
}

test("previews and confirms the exact linked-branch proposal", async ({ page }) => {
  const calls = await openIntentScenario(page, "success");
  await prepareIntent(page);
  const panel = page.getByRole("region", { name: "Create pull request from branch" });
  await expect(panel).toContainText("acme/widget");
  await expect(panel).toContainText("Target · main");
  await expect(panel).toContainText("Related");
  await page.getByRole("button", { name: "Confirm create pull request" }).click();
  await expect(panel).toContainText("Operation · created · pull request #42");
  expect(calls.confirmations()).toBe(1);
});

test("explains when repository access is unavailable", async ({ page }) => {
  await openIntentScenario(page, "unavailable");
  await expect(page.getByText(/GitHub branch links are unavailable/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save proposal and preview" })).toHaveCount(0);
});

test("requires review again when the head becomes stale", async ({ page }) => {
  const calls = await openIntentScenario(page, "stale");
  await prepareIntent(page);
  await page.getByRole("button", { name: "Confirm create pull request" }).click();
  await expect(page.getByRole("alert")).toContainText("stale");
  await expect(page.getByRole("button", { name: "Confirm create pull request" })).toHaveCount(0);
  expect(calls.confirmations()).toBe(0);
});

test("recovers an uncertain response only after explicit exact selection", async ({ page }) => {
  const calls = await openIntentScenario(page, "lost");
  await prepareIntent(page);
  await page.getByRole("button", { name: "Confirm create pull request" }).click();
  await expect(page.getByRole("alert")).toContainText("unknown");
  await page.getByRole("button", { name: "Refresh proposal status" }).click();
  await expect(page.getByText(/Operation · unknown/)).toBeVisible();
  await page.getByLabel("Pull request number").fill("42");
  await page.getByRole("button", { name: "Reconcile selected pull request" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText(/Operation · unknown/)).toBeVisible();
  await page.getByLabel("Pull request number").fill("43");
  await page.getByRole("button", { name: "Reconcile selected pull request" }).click();
  await expect(page.getByText(/Operation · reconciled · pull request #43/)).toBeVisible();
  expect(calls.confirmations()).toBe(1);
});

test("branch proposal controls have labels and keyboard focus order", async ({ page }) => {
  await openIntentScenario(page, "success");
  const base = page.getByRole("textbox", { name: "Target base branch" });
  const relationship = page.getByRole("combobox", { name: "Relationship" }).last();
  await base.focus();
  await expect(base).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(relationship).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Pull request title" })).toBeFocused();
});

test("does not offer confirmation when the writer is not configured", async ({ page }) => {
  const calls = await openIntentScenario(page, "writer-unavailable");
  await page.getByLabel("Target base branch").fill("main");
  await page.getByLabel("Pull request title").fill("Review checkout");
  await page.getByRole("button", { name: "Save proposal and preview" }).click();
  await expect(page.getByRole("alert")).toContainText("provider is configured");
  await expect(page.getByRole("button", { name: "Confirm create pull request" })).toHaveCount(0);
  expect(calls.confirmations()).toBe(0);
});

async function reopenIntentWork(page: Page, name: string) {
  await page.reload();
  await page.getByRole("button", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("button", { name, exact: true }).click();
}

test("reload recovers a recorded confirmation without resubmitting", async ({ page }) => {
  const calls = await openIntentScenario(page, "lost-recorded");
  await prepareIntent(page);
  const original = calls.createdIds[0];
  await page.getByRole("button", { name: "Confirm create pull request" }).click();
  await expect(page.getByRole("alert")).toContainText("unknown");
  const before = calls.statusReads();

  await reopenIntentWork(page, calls.workName);

  await expect(page.getByText(/Operation · created · pull request #42/)).toBeVisible();
  await expect(page.getByText(`Proposal reference · ${original}`)).toBeVisible();
  expect(calls.statusReads()).toBeGreaterThan(before);
  expect(calls.createdIds).toEqual([original]);
  expect(calls.confirmations()).toBe(1);
  await expect(page.getByRole("button", { name: "Confirm create pull request" })).toHaveCount(0);
});

test("reload never confirms when the browser request did not reach Product Tree", async ({
  page,
}) => {
  const calls = await openIntentScenario(page, "never-reached");
  await prepareIntent(page);
  const original = calls.createdIds[0];
  await page.getByRole("button", { name: "Confirm create pull request" }).click();
  await expect(page.getByRole("alert")).toContainText("unknown");
  const before = calls.statusReads();

  await reopenIntentWork(page, calls.workName);

  await expect(page.getByText(/No operation is visible yet/)).toBeVisible();
  await expect(page.getByText(`Proposal reference · ${original}`)).toBeVisible();
  expect(calls.statusReads()).toBeGreaterThan(before);
  expect(calls.createdIds).toEqual([original]);
  expect(calls.confirmations()).toBe(1);
  await expect(page.getByRole("button", { name: "Confirm create pull request" })).toHaveCount(0);
});

test("GitHub settings reports unavailable and limits repository selection to Owners", async ({
  page,
}) => {
  const github = "**/api" + url + "/github";
  await page.route(github + "/connection", (route) =>
    route.fulfill({ json: { available: false, connection: null, authorization: null } }),
  );
  await page.route(github + "/consents/pending", (route) => route.fulfill({ json: [] }));
  const state = await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await expect(page.getByRole("heading", { name: "Product settings", exact: true })).toBeFocused();
  await expect(page.getByText("GitHub authorization is currently unavailable.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Select repository" })).toBeDisabled();
  state.role = "viewer";
  await page.reload();
  await expect(page.getByRole("heading", { name: "GitHub connection" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select repository" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Authorize my GitHub account" })).toBeDisabled();
});

test("GitHub consent returns to the initiating product and requires explicit confirmation", async ({
  page,
}) => {
  const github = "**/api" + url + "/github";
  let confirmed = 0;
  let returned = false;
  let saved = false;
  const candidate = { installation_id: 17, repository_id: 31, owner: "acme", repository: "widget" };
  const revision = crypto.randomUUID();
  const pending = {
    id: crypto.randomUUID(),
    action: "select_repository",
    expires_at: "2099-01-01T00:00:00Z",
    state: "ready",
    confirmation_available: true,
    connection_revision: null,
    authorization_revision: null,
    user_id: 23,
    login: "person",
    candidates: [candidate],
  };
  await page.route(github + "/connection", (route) =>
    route.fulfill({
      json: {
        available: true,
        connection: saved ? { ...candidate, revision } : null,
        authorization: saved ? { github_user_id: 23, revision } : null,
      },
    }),
  );
  await page.route(github + "/consents/pending", (route) =>
    route.fulfill({ json: returned && !saved ? [pending] : [] }),
  );
  await page.route(github + "/consents/revisions?*", (route) =>
    route.fulfill({ json: { connection_revision: null, authorization_revision: null } }),
  );
  await page.route(github + "/consents", (route) => {
    const target = new URL("https://github.com/login/oauth/authorize");
    target.searchParams.set("redirect_uri", "http://localhost:4179/api/github/oauth/callback");
    target.searchParams.set("state", "fixture-state");
    target.searchParams.set("code_challenge", "fixture-challenge");
    target.searchParams.set("code_challenge_method", "S256");
    return route.fulfill({
      json: { authorization_url: target.href, expires_at: pending.expires_at },
    });
  });
  await page.route("https://github.com/login/oauth/authorize?*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<script>location.replace("http://localhost:4179/api/github/oauth/callback?state=fixture-state&code=fixture-code")</script>',
    }),
  );
  await page.route("**/api/github/oauth/callback?*", (route) => {
    returned = true;
    return route.fulfill({ status: 303, headers: { location: "http://localhost:4179/" } });
  });
  await page.route(github + "/consents/pending/*/confirm", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      user_id: 23,
      login: "person",
      candidate,
      connection_revision: null,
      authorization_revision: null,
    });
    confirmed += 1;
    saved = true;
    return route.fulfill({ status: 204 });
  });
  await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await page.getByRole("button", { name: "Select repository" }).click();
  await expect.poll(() => returned).toBe(true);
  await expect(page).toHaveURL(new RegExp("/products/" + requestId + ".*view=settings"));
  await expect(page.getByText("GitHub authorization was started.", { exact: false })).toBeVisible();
  expect(page.url()).not.toContain("fixture-state");
  expect(page.url()).not.toContain("fixture-code");
  await expect(page.getByText("GitHub identity:", { exact: false })).toBeVisible();
  await page.getByRole("radio", { name: /acme\/widget/ }).check();
  expect(confirmed).toBe(0);
  await page.getByRole("button", { name: "Confirm identity and repository" }).click();
  await expect(page.getByText("GitHub access saved in Product Tree.")).toBeVisible();
  await expect(page.getByText("acme/widget")).toBeVisible();
  expect(confirmed).toBe(1);
});

test("GitHub pending review rejects stale requests and permits safe discard", async ({ page }) => {
  const github = "**/api" + url + "/github";
  let present = true;
  const pending = {
    id: crypto.randomUUID(),
    action: "select_repository",
    expires_at: "2000-01-01T00:00:00Z",
    state: "stale",
    confirmation_available: false,
    connection_revision: null,
    authorization_revision: null,
    user_id: null,
    login: null,
    candidates: [],
  };
  await page.route(github + "/connection", (route) =>
    route.fulfill({ json: { available: true, connection: null, authorization: null } }),
  );
  await page.route(github + "/consents/pending", (route) =>
    route.fulfill({ json: present ? [pending] : [] }),
  );
  await page.route(github + "/consents/pending/*", (route) => {
    present = false;
    return route.fulfill({ status: 204 });
  });
  await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await expect(
    page.getByText("This request expired or changed. Discard it and start again."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm identity and repository" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Discard request" }).click();
  await expect(page.getByText("GitHub request discarded.")).toBeVisible();
});

test("members can only review the selected repository", async ({ page }) => {
  const github = "**/api" + url + "/github";
  const revision = crypto.randomUUID();
  const selected = { owner: "acme", repository: "widget", repository_id: 31, installation_id: 17 };
  const other = { owner: "acme", repository: "other", repository_id: 32, installation_id: 17 };
  await page.route(github + "/connection", (route) =>
    route.fulfill({
      json: { available: true, connection: { ...selected, revision }, authorization: null },
    }),
  );
  await page.route(github + "/consents/pending", (route) =>
    route.fulfill({
      json: [
        {
          id: crypto.randomUUID(),
          action: "authorize_user",
          expires_at: "2099-01-01T00:00:00Z",
          state: "ready",
          confirmation_available: true,
          connection_revision: revision,
          authorization_revision: null,
          user_id: 23,
          login: "person",
          candidates: [selected, other],
        },
      ],
    }),
  );
  const state = await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  state.role = "viewer";
  await page.reload();
  await page.getByRole("link", { name: "Product settings" }).click();
  await expect(page.getByRole("radio", { name: /acme\/widget/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /acme\/other/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change repository" })).toHaveCount(0);
});

test("local GitHub status remains visible when pending requests are unavailable", async ({
  page,
}) => {
  const github = "**/api" + url + "/github";
  const revision = crypto.randomUUID();
  await page.route(github + "/connection", (route) =>
    route.fulfill({
      json: {
        available: false,
        connection: {
          owner: "acme",
          repository: "widget",
          repository_id: 31,
          installation_id: 17,
          revision,
        },
        authorization: { github_user_id: 23, revision },
      },
    }),
  );
  await page.route(github + "/consents/pending", (route) =>
    problem(route, 503, "github_secrets_unavailable"),
  );
  await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await expect(page.getByText("acme/widget")).toBeVisible();
  await expect(page.getByText("Local authorization: GitHub account ID 23")).toBeVisible();
  await expect(page.getByText("Pending GitHub requests could not be loaded.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry pending requests" })).toBeVisible();
});

test("a stale GitHub confirmation never appears successful", async ({ page }) => {
  const github = "**/api" + url + "/github";
  const candidate = { installation_id: 17, repository_id: 31, owner: "acme", repository: "widget" };
  const pending = {
    id: crypto.randomUUID(),
    action: "select_repository",
    expires_at: "2099-01-01T00:00:00Z",
    state: "ready",
    confirmation_available: true,
    connection_revision: null,
    authorization_revision: null,
    user_id: 23,
    login: "person",
    candidates: [candidate],
  };
  let confirmations = 0;
  await page.route(github + "/connection", (route) =>
    route.fulfill({ json: { available: true, connection: null, authorization: null } }),
  );
  await page.route(github + "/consents/pending", (route) => route.fulfill({ json: [pending] }));
  await page.route(github + "/consents/pending/*/confirm", (route) => {
    confirmations += 1;
    return problem(route, 409, "github_consent_changed");
  });
  await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await page.getByRole("radio", { name: /acme\/widget/ }).check();
  await page.getByRole("button", { name: "Confirm identity and repository" }).click();
  await expect(page.getByRole("alert")).toContainText("result could not be verified");
  await expect(page.getByText("GitHub access saved in Product Tree.")).toHaveCount(0);
  expect(confirmations).toBe(1);
});

test("removing local GitHub authorization explains that GitHub access remains", async ({
  page,
}) => {
  const github = "**/api" + url + "/github";
  const revision = crypto.randomUUID();
  let authorized = true;
  await page.route(github + "/connection", (route) =>
    route.fulfill({
      json: {
        available: false,
        connection: {
          owner: "acme",
          repository: "widget",
          repository_id: 31,
          installation_id: 17,
          revision,
        },
        authorization: authorized ? { github_user_id: 23, revision } : null,
      },
    }),
  );
  await page.route(github + "/consents/pending", (route) => route.fulfill({ json: [] }));
  await page.route(github + "/authorization/disconnect", (route) => {
    expect(route.request().postDataJSON()).toEqual({ revision });
    authorized = false;
    return route.fulfill({ status: 204 });
  });
  await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await page.getByRole("button", { name: "Remove my authorization" }).click();
  await expect(
    page.getByText("This removes access in Product Tree.", { exact: false }),
  ).toContainText("does not revoke access on GitHub");
  await page.getByRole("button", { name: "Confirm removal" }).click();
  await expect(page.getByRole("status")).toContainText("GitHub access was not revoked.");
  await expect(page.getByText("You have not authorized your GitHub account.")).toBeVisible();
});

test("lost GitHub confirmation response is resolved by refreshing status", async ({ page }) => {
  const github = "**/api" + url + "/github";
  const candidate = { installation_id: 17, repository_id: 31, owner: "acme", repository: "widget" };
  const revision = crypto.randomUUID();
  const pending = {
    id: crypto.randomUUID(),
    action: "select_repository",
    expires_at: "2099-01-01T00:00:00Z",
    state: "ready",
    confirmation_available: true,
    connection_revision: null,
    authorization_revision: null,
    user_id: 23,
    login: "person",
    candidates: [candidate],
  };
  let saved = false;
  let confirmations = 0;
  await page.route(github + "/connection", (route) =>
    route.fulfill({
      json: {
        available: true,
        connection: saved ? { ...candidate, revision } : null,
        authorization: saved ? { github_user_id: 23, revision } : null,
      },
    }),
  );
  await page.route(github + "/consents/pending", (route) =>
    route.fulfill({ json: saved ? [] : [pending] }),
  );
  await page.route(github + "/consents/pending/*/confirm", (route) => {
    confirmations += 1;
    saved = true;
    return route.abort("connectionreset");
  });
  await open(page, {
    background: "mountains",
    icon: "box",
    releases: [],
    epics: [],
    features: [],
    pbis: [],
  });
  await page.getByRole("link", { name: "Product settings" }).click();
  await page.getByRole("radio", { name: /acme\/widget/ }).check();
  await page.getByRole("button", { name: "Confirm identity and repository" }).click();
  await expect(
    page.getByText(
      "The confirmation result is unknown. Refresh GitHub status before trying again.",
    ),
  ).toBeVisible();
  await expect(page.getByText("GitHub access saved in Product Tree.")).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh GitHub status" }).click();
  await expect(page.getByText("Local authorization: GitHub account ID 23")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm identity and repository" })).toHaveCount(
    0,
  );
  expect(confirmations).toBe(1);
});
