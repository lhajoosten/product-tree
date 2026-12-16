import { writeFile } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";
import { createServer } from "vite";
import type { ResponsiveBones } from "boneyard-js";
import type { Specification, TreeSnapshot } from "../src/api/generated/types.gen";
import { fixture, requestId, secondAccount, workspaceId } from "./identity.ts";

const baseURL = "http://127.0.0.1:4181";
const workspace = "/workspaces/" + workspaceId;
const product = workspace + "/products/" + requestId;
const item = (name: string) => ({ id: crypto.randomUUID(), name });
const epic = { ...item("Ordering"), release_ids: [] };
const feature = { ...item("Checkout"), epic_id: epic.id, release_ids: [] };
const pbis = ["Card", "Cash", "Invoice"].map((name, index) => ({
  ...item(name),
  priority: index + 1,
  feature_id: feature.id,
  release_id: null,
}));
const tree: TreeSnapshot = {
  icon: "chef",
  background: "coast",
  releases: [item("First release")],
  epics: [epic],
  features: [feature],
  pbis,
  sprints: [{ ...item("Delivery week"), pbi_ids: pbis.map((p) => p.id) }],
};
const draft: Specification = {
  revision: 1,
  goal: "Accept payments",
  scope: "Checkout",
  rules: "",
  examples: "",
  questions: "",
  criteria: [],
  tasks: [],
};

async function prepare(page: Page) {
  // Never fall through to a developer's API proxy or read a live account.
  await page.route("/api/**", (route) => route.abort());
  const state = await fixture(page);
  const summary = { id: requestId, name: "Meal Picker" };
  await page.route("**/api" + workspace + "/members", (route) =>
    route.fulfill({
      json: [
        { id: state.account, name: "Workspace owner", role: "owner" },
        { id: secondAccount, name: "Leo Park", role: "editor" },
      ],
    }),
  );
  await page.route("**/api" + workspace + "/products", (route) =>
    route.fulfill({ json: [summary, item("Store"), item("Payments")] }),
  );
  await page.route("**/api" + product, (route) => route.fulfill({ json: summary }));
  await page.route("**/api" + product + "/roles", (route) => route.fulfill({ json: [] }));
  await page.route("**/api" + product + "/tree", (route) => route.fulfill({ json: tree }));
  await page.route("**/api" + product + "/tree/pbis/*/specification", (route) =>
    route.fulfill({ json: draft }),
  );
}

const layouts: Record<string, ResponsiveBones> = {};
async function capture(page: Page, name: string, selector = ".app") {
  const result = await page.locator(selector).evaluate(async (element, layoutName) => {
    await document.fonts.ready;
    const { snapshotBones, normalizeBone } = await import("/e2e/boneyard.ts");
    const snapshot = snapshotBones(element, layoutName);
    snapshot.bones = snapshot.bones.map((raw) => {
      const { x, y, w, h, r, c } = normalizeBone(raw);
      return c ? [x, y, w, h, r, true] : [x, y, w, h, r];
    });
    return snapshot;
  }, name);
  if (!result.bones.length) throw new Error("Empty layout for " + name);
  const layout = (layouts[name] ??= { breakpoints: {} });
  layout.breakpoints[result.viewportWidth] = result;
}

async function generate(page: Page) {
  await prepare(page);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  for (const width of [375, 640, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, path] of Object.entries({
      account: "/",
      join: "/?join=true",
      settings: workspace + "?tab=settings",
      members: workspace + "?tab=members",
      products: workspace,
      tree: product,
      backlog: product + "?view=backlog#product",
      sprint: product + "?view=sprint#product",
      detail: product + "#product/pbi/" + pbis[0].id,
    })) {
      console.log(width, name);
      await page.goto(path);
      await page.locator("main h1").waitFor();
      await page
        .locator("main :is(.workspace-page, .tree-layout, .picker, form)")
        .first()
        .waitFor();
      if (name === "detail") await page.locator('[data-layout="draft"]').waitFor();
      await capture(page, name);
      if (name === "detail") await capture(page, "draft", '[data-layout="draft"]');
      if (name === "products") {
        await page.getByRole("button", { name: "Product roles for Meal Picker" }).click();
        await capture(page, "roles", '[data-layout="roles"]');
      }
    }
  }
  await writeFile("src/layouts.bones.json", JSON.stringify(layouts) + "\n");
}

const server = await createServer({
  server: { host: "127.0.0.1", port: 4181, strictPort: true, open: false },
});
try {
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL, reducedMotion: "reduce" });
    page.on("pageerror", (error) => {
      throw error;
    });
    page.setDefaultTimeout(5000);
    await generate(page);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
