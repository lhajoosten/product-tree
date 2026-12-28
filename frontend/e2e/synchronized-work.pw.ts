import { expect, test, type Page } from "@playwright/test";
import { problem, requestId, secondAccount, workspaceId } from "./identity";
import { prepareLayouts } from "./layouts";
import type { TreeSnapshot, Execution, Action, Stage } from "../src/api/generated/types.gen";
import {
  zExecutionEdit,
  zReleaseAssignment,
  zSprintAssignment,
} from "../src/api/generated/zod.gen";

const directory = "/workspaces/" + workspaceId + "/products";
const product = directory + "/" + requestId;
const item = (name: string) => ({ id: crypto.randomUUID(), name });
const epic = item("Ordering");
const feature = item("Checkout");
const release = item("Checkout 1.4");
const card = item("Retry a declined card");
const invoice = item("Send a VAT invoice");
const refund = item("Refund a duplicate payment");
const sprint = item("Checkout reliability");
const next = item("Payment recovery");

function snapshot(): TreeSnapshot {
  return {
    icon: "chef",
    background: "coast",
    epics: [{ ...epic, release_ids: [release.id] }],
    features: [{ ...feature, epic_id: epic.id, release_ids: [release.id] }],
    releases: [release],
    pbis: [card, invoice, refund].map((work, index) => ({
      ...work,
      feature_id: feature.id,
      release_id: null,
      priority: 3 - index,
      estimate_minutes: 30 * (index + 1),
    })),
    sprints: [
      { ...sprint, state: "active", pbi_ids: [card.id] },
      { ...next, pbi_ids: [invoice.id] },
    ],
  };
}

test.beforeEach(async ({ page, baseURL }) => {
  await prepareLayouts(page);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  await page.route("**/tree/pbis/*/branch/links", (route) => route.fulfill({ json: [] }));
});

async function load(page: Page, tree: TreeSnapshot, suffix = "?view=backlog") {
  await page.route("**/api" + product + "/tree", (route) => route.fulfill({ json: tree }));
  await page.goto(product + suffix);
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
function current(page: Page) {
  return page.locator('[data-work-id][aria-current="true"]');
}

test("a deep-linked PBI follows board, list and Back, then expires on product switch", async ({
  page,
}) => {
  const tree = snapshot();
  const other = { id: secondAccount, name: "Dispatch" };
  await page.route("**/api" + directory, (route) =>
    route.fulfill({ json: [{ id: requestId, name: "Meal Picker" }, other] }),
  );
  await page.route("**/api" + directory + "/" + other.id, (route) =>
    route.fulfill({ json: other }),
  );
  await page.route("**/api" + directory + "/" + other.id + "/tree", (route) =>
    route.fulfill({ json: { ...tree, pbis: [], sprints: [] } }),
  );
  await load(page, tree, "#product/pbi/" + card.id);
  await expect(page.getByRole("heading", { name: card.name, level: 1 })).toBeVisible();
  await button(page, "Sprints").press("Enter");
  await expect(current(page)).toHaveAttribute("data-work-id", card.id);
  await button(page, "List").press("Enter");
  await expect(current(page)).toContainText(card.name);
  await button(page, "Backlog").press("Enter");
  await expect(current(page)).toHaveAttribute("data-work-id", card.id);
  await page.goBack();
  await expect(button(page, "List")).toHaveAttribute("aria-pressed", "true");
  await expect(current(page)).toContainText(card.name);
  await page.getByRole("button", { name: /Switch product,/ }).press("Enter");
  await page.getByRole("link", { name: other.name }).press("Enter");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(other.name);
  await button(page, "Backlog").click();
  await expect(page.getByRole("heading", { name: "Product backlog" })).toBeVisible();
  await expect(current(page)).toHaveCount(0);
  await expect(page.getByText(card.name, { exact: false })).toHaveCount(0);
});

test("hidden work can be revealed without writing or widening the selected feature", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/tree")) writes.push(request.url());
  });
  await load(page, snapshot(), "?view=backlog#product/feature/" + feature.id);
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  const list = page.getByRole("list", { name: "Prioritized PBIs" });
  await search.fill("VAT");
  await list.getByRole("button", { name: invoice.name, exact: true }).press("Enter");
  await page.getByRole("dialog", { name: invoice.name }).press("Escape");
  await button(page, "Sprints").press("Enter");
  await expect(page.getByText("In another sprint.", { exact: false })).toBeVisible();
  await button(page, "Go to " + next.name).press("Enter");
  await expect(current(page)).toHaveAttribute("data-work-id", invoice.id);
  await expect(page.getByLabel("Selected sprint")).toHaveValue(next.id);
  await button(page, "Backlog").press("Enter");
  await expect(search).toHaveValue("VAT");
  await search.fill("card");
  await button(page, "Reveal in backlog").press("Enter");
  await expect(current(page)).toContainText(invoice.name);
  await expect(list.getByRole("button", { name: invoice.name, exact: true })).toBeFocused();
  expect(new URL(page.url()).hash).toBe("#product/feature/" + feature.id);
  await list.getByRole("button", { name: refund.name, exact: true }).click();
  await page.getByRole("dialog", { name: refund.name }).press("Escape");
  await button(page, "Sprints").click();
  await expect(page.getByText("No sprint assigned.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Open selected PBI" }).click();
  await expect(page.getByRole("heading", { level: 1, name: refund.name })).toBeVisible();
  expect(writes).toEqual([]);
});

test("batch release preview cancels safely and retries only a failed assignment", async ({
  page,
}) => {
  const tree = snapshot();
  const original = structuredClone(tree);
  const writes: string[] = [];
  await page.route("**/tree/pbis/*/release", async (route) => {
    const id = route.request().url().split("/").at(-2);
    const row = tree.pbis.find((p) => p.id === id);
    if (!row) throw new Error("Missing PBI");
    const assignment = zReleaseAssignment.parse(route.request().postDataJSON());
    expect(assignment.expected_release_id).toBeNull();
    expect(assignment.release_id).toBe(release.id);
    writes.push(row.id);
    if (row.id === invoice.id && writes.length === 2)
      return problem(route, 409, "assignment_changed");
    row.release_id = assignment.release_id;
    return route.fulfill({ status: 204 });
  });
  await load(page, tree);
  await button(page, "Select PBIs").press("Enter");
  for (const name of [card.name, invoice.name])
    await page.getByRole("checkbox", { name: "Select " + name }).press("Space");
  const dialog = page.getByRole("dialog", { name: /Edit planning/ });
  async function preview() {
    await button(page, "Edit planning").press("Enter");
    await dialog.getByRole("combobox", { name: "Change", exact: true }).selectOption("release");
    await dialog.getByRole("combobox", { name: "Destination release" }).selectOption(release.id);
    await expect(dialog.getByText("30 min", { exact: false })).toBeVisible();
    await expect(dialog.getByText("60 min", { exact: false })).toBeVisible();
  }
  await preview();
  await dialog.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
  await preview();
  await button(page, "Apply (2)").click();
  await button(page, "Retry failed (1)").click();
  await expect(dialog.getByText("2 saved")).toBeVisible();
  await button(page, "Done").click();
  expect(writes).toEqual([card.id, invoice.id, invoice.id]);
  expect(tree.sprints).toEqual(original.sprints);
  expect(tree.pbis).toEqual(
    original.pbis.map((p) => (p.id === refund.id ? p : { ...p, release_id: release.id })),
  );
});

test("plan a visible PBI once, then inspect the same work on the sprint board", async ({
  page,
}) => {
  const tree = snapshot();
  const writes: string[] = [];
  await page.route("**/tree/pbis/*/sprint", async (route) => {
    const body = zSprintAssignment.parse(route.request().postDataJSON());
    expect(body).toMatchObject({ sprint_id: sprint.id, included: true });
    const id = route.request().url().split("/").at(-2);
    if (!id) throw new Error("Missing PBI");
    writes.push(id);
    tree.sprints?.[0].pbi_ids.push(id);
    return route.fulfill({ status: 204 });
  });
  await load(page, tree);
  await button(page, "Select PBIs").click();
  await page.getByRole("checkbox", { name: "Select " + invoice.name }).check();
  await page.getByRole("checkbox", { name: "Select " + refund.name }).check();
  const search = page.getByLabel("Search backlog");
  await search.fill("Refund");
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await search.clear();
  await expect(page.getByRole("checkbox", { name: "Select " + invoice.name })).not.toBeChecked();
  await button(page, "Edit planning").click();
  await page.getByLabel("Destination sprint").selectOption(sprint.id);
  await button(page, "Apply (1)").click();
  await button(page, "Done").click();
  expect(writes).toEqual([refund.id]);
  await page
    .getByRole("list", { name: "Prioritized PBIs" })
    .getByRole("button", { name: refund.name, exact: true })
    .click();
  await page.getByRole("dialog", { name: refund.name }).press("Escape");
  await button(page, "Sprints").click();
  await expect(current(page)).toHaveAttribute("data-work-id", refund.id);
  await expect(page.getByRole("article", { name: refund.name })).toHaveCount(1);
});

test("mismatched and offline execution cannot submit, and denial hides cached actions", async ({
  page,
  context,
}) => {
  let revision = 2;
  let denied = false;
  let writes = 0;
  await page.route("**/tree/pbis/*/execution", (route) => {
    if (route.request().method() !== "GET") writes++;
    if (denied) return problem(route, 403, "permission_denied");
    return route.fulfill({
      json: {
        version: 5,
        spec_revision: revision,
        parent: { stage: "draft", task_id: null, actions: ["ready"] },
        tasks: [],
        history: [],
      },
    });
  });
  await load(page, snapshot());
  const row = page
    .getByRole("list", { name: "Prioritized PBIs" })
    .getByRole("button", { name: card.name, exact: true });
  await row.click();
  const panel = page.getByRole("dialog", { name: card.name });
  const ready = panel.getByRole("button", { name: "Mark ready", exact: true });
  await expect(panel.getByText(/Work uses revision 2/)).toBeVisible();
  await expect(ready).toBeDisabled();
  revision = 1;
  await button(page, "Refresh work").click();
  await expect(ready).toBeEnabled();
  await context.setOffline(true);
  await expect(ready).toBeDisabled();
  await expect(panel.getByText(/Offline/)).toBeVisible();
  denied = true;
  await context.setOffline(false);
  await panel.press("Escape");
  await row.click();
  await expect(panel.getByText(/access to execution history/)).toBeVisible();
  await expect(ready).toHaveCount(0);
  expect(writes).toBe(0);
});

test("plan, start, revise evidence and check release readiness for one PBI", async ({
  page,
}, info) => {
  const tree = snapshot();
  const work = tree.pbis[1];
  work.stage = "ready";
  const evidence =
    "VAT invoice runbook v2 · verify tax reference and record the original invoice number before sending";
  const execution: Execution = {
    spec_revision: 1,
    version: 1,
    parent: { task_id: null, stage: "ready", actions: ["start"] },
    tasks: [],
    history: [],
  };
  const writes: string[] = [];
  await page.route("**/tree/pbis/" + work.id + "/release", async (route) => {
    const body = zReleaseAssignment.parse(route.request().postDataJSON());
    expect(body).toMatchObject({ expected_release_id: null, release_id: release.id });
    work.release_id = body.release_id;
    writes.push("release");
    return route.fulfill({ status: 204 });
  });
  // Controlled solo policy. The fixture never issues a claim or a provider verdict.
  const steps: [Action, Stage, Action[]][] = [
    ["start", "in_progress", ["submit_non_code"]],
    ["submit_non_code", "in_review", ["complete", "request_changes"]],
    ["request_changes", "in_progress", ["submit_non_code"]],
    ["submit_non_code", "in_review", ["complete", "request_changes"]],
    ["complete", "implemented", []],
  ];
  await page.route("**/tree/pbis/" + work.id + "/execution", (route) => {
    if (route.request().method() === "POST") {
      const body = zExecutionEdit.parse(route.request().postDataJSON());
      const [action, stage, actions] = steps[execution.version - 1];
      expect(body).toMatchObject({
        action,
        version: execution.version,
        spec_revision: 1,
        task_id: null,
      });
      writes.push(body.action);
      const previous = execution.parent.stage;
      work.stage = stage;
      execution.parent = { ...execution.parent, stage, actions };
      execution.version++;
      execution.history.push({
        actor_id: requestId,
        occurred_at: "2026-03-03T11:0" + execution.version + ":00Z",
        version: execution.version,
        task_id: null,
        action,
        previous,
        result: stage,
        parent_before: previous,
        parent_after: stage,
        reason: body.reason ?? null,
        spec_revision: 1,
        policy_revision: 1,
      });
    }
    return route.fulfill({ json: execution });
  });
  await load(page, tree, "?view=backlog&board=false&sprint=" + next.id);
  await button(page, "Select PBIs").press("Enter");
  await page.getByRole("checkbox", { name: "Select " + work.name }).press("Space");
  await button(page, "Edit planning").press("Enter");
  const preview = page.getByRole("dialog", { name: /Edit planning/ });
  await preview.getByRole("combobox", { name: "Change", exact: true }).selectOption("release");
  await preview.getByLabel("Destination release").selectOption(release.id);
  await expect(button(page, "Apply (1)")).toBeEnabled();
  await info.attach("Plan", {
    body: await page.screenshot({ path: info.outputPath("Plan.png") }),
    contentType: "image/png",
  });
  await button(page, "Apply (1)").press("Enter");
  await expect(button(page, "Done")).toBeEnabled();
  await button(page, "Done").press("Enter");
  await expect(preview).toHaveCount(0);
  await button(page, "Sprints").press("Enter");
  const sprintList = page.getByRole("list", { name: "Sprint PBIs" });
  await sprintList.getByRole("button", { name: work.name, exact: true }).press("Enter");
  const panel = page.getByRole("dialog", { name: work.name });
  async function decide(label: string, note?: string) {
    const count = writes.length;
    const trigger = panel.getByRole("button", { name: label, exact: true });
    await expect(trigger).toBeEnabled();
    await trigger.press("Enter");
    if (note) await panel.getByRole("textbox").fill(note);
    expect(writes).toHaveLength(count);
    await panel.getByRole("button", { name: "Confirm · " + label, exact: true }).press("Enter");
    await expect.poll(() => writes.length).toBe(count + 1);
  }
  await decide("Start work");
  await decide("Submit non-code evidence", "VAT invoice runbook v1 · verify tax reference");
  await decide("Request changes", "Include the original invoice number");
  await expect(panel.getByText(/Include the original invoice number/).first()).toBeVisible();
  await decide("Submit non-code evidence", evidence);
  await expect(panel.getByText("Evidence · " + evidence, { exact: false })).toBeVisible();
  await expect(panel.getByText("In review", { exact: true })).toBeVisible();
  await expect(current(page)).toContainText("In review");
  await expect(button(page, "Confirm implementation")).toBeEnabled();
  await info.attach("Review", {
    body: await page.screenshot({ path: info.outputPath("Review.png") }),
    contentType: "image/png",
  });
  await decide("Confirm implementation");
  await expect(panel.getByText(/still needs verified evidence/)).toBeVisible();
  await panel.getByRole("link", { name: "Review release readiness for " + release.name }).click();
  await expect(page.getByRole("region", { name: "Whole release" })).toContainText(
    "1 awaiting approval",
  );
  await button(page, "Sprints").click();
  await expect(page.getByRole("combobox", { name: "Selected sprint" })).toHaveValue(next.id);
  await expect(button(page, "List")).toHaveAttribute("aria-pressed", "true");
  await expect(current(page)).toHaveAttribute("data-work-id", work.id);
  expect(writes).toEqual(["release", ...steps.map(([action]) => action)]);
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [390, 820, 1440]) {
    test("selected work at " + width + " px in " + colorScheme, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      const tree = snapshot();
      tree.pbis[0].name =
        "Retry a declined card after the checkout session expires without authorizing the same payment twice";
      await load(page, tree);
      const row = page
        .getByRole("list", { name: "Prioritized PBIs" })
        .getByRole("button", { name: tree.pbis[0].name, exact: true });
      await row.press("Enter");
      const dialog = page.getByRole("dialog", { name: tree.pbis[0].name });
      await expect(dialog.getByText("Accept payments", { exact: false }).first()).toBeVisible();
      await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await info.attach("Inspector", {
        body: await page.screenshot({ path: info.outputPath("Inspector.png") }),
        contentType: "image/png",
      });
      await dialog.press("Escape");
      await expect(row).toBeFocused();
      await button(page, "Sprints").press("Enter");
      await expect(current(page)).toBeVisible();
      await expect(current(page)).toHaveAttribute("data-work-id", card.id);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      expect(
        await page
          .locator("[data-product-content]")
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await info.attach("Board", {
        body: await page.screenshot({ path: info.outputPath("Board.png") }),
        contentType: "image/png",
      });
    });
  }
}

test("return from the Explorer to the selected backlog row and its scroll position", async ({
  page,
}) => {
  const tree = snapshot();
  const extra = Array.from({ length: 36 }, (_, index) => ({
    ...tree.pbis[2],
    id: crypto.randomUUID(),
    priority: 40 + index,
    name: "Review payment event " + (index + 1),
  }));
  tree.pbis.push(...extra);
  await load(page, tree, "?view=backlog#product/feature/" + feature.id);
  const scope = page.locator("[data-product-content]");
  const row = page
    .getByRole("list", { name: "Prioritized PBIs" })
    .getByRole("button", { name: card.name, exact: true });
  await row.scrollIntoViewIfNeeded();
  await row.press("Enter");
  await page.getByRole("dialog", { name: card.name }).press("Escape");
  const top = await scope.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  const treeItem = page
    .getByRole("navigation", { name: "Product hierarchy" })
    .getByRole("button", { name: card.name, exact: true });
  await expect(treeItem).toHaveAttribute("aria-current", "true");
  await treeItem.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: card.name })).toBeVisible();
  await button(page, "Backlog").press("Enter");
  await expect(row).toBeFocused();
  expect(await scope.evaluate((el) => el.scrollTop)).toBeCloseTo(top, 0);
  await button(page, "Sprints").press("Enter");
  await expect(current(page)).toHaveAttribute("data-work-id", card.id);
  await page.getByRole("link", { name: "Open full PBI " + card.name }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: card.name })).toBeVisible();
  await button(page, "Backlog").press("Enter");
  await expect(current(page)).toHaveAttribute("data-work-id", card.id);
  expect(new URL(page.url()).hash).toBe("#product/feature/" + feature.id);
  await expect(row).toBeInViewport();
});

test("empty scope and denied execution keep the product accessible without enabling writes", async ({
  page,
}) => {
  const tree = snapshot();
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.url().includes("/tree")) writes.push(r.url());
  });
  await page.route("**/api/workspaces/" + workspaceId, (route) =>
    route.fulfill({ json: { id: workspaceId, name: "Design workspace", role: "viewer" } }),
  );
  await page.route("**/tree/pbis/*/execution", (route) => problem(route, 403, "permission_denied"));
  await load(page, tree);
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  await search.fill("unmatched payment reference");
  await expect(page.getByText("No PBIs match these filters.")).toBeVisible();
  await search.clear();
  await expect(button(page, "Select PBIs")).toHaveCount(0);
  const row = page
    .getByRole("list", { name: "Prioritized PBIs" })
    .getByRole("button", { name: card.name, exact: true });
  await row.press("Enter");
  const dialog = page.getByRole("dialog", { name: card.name });
  await expect(dialog.getByText(/access to execution history/)).toBeVisible();
  await expect(dialog.getByText("Edit planning")).toHaveCount(0);
  await dialog.press("Escape");
  await expect(row).toBeFocused();
  expect(writes).toEqual([]);
});
