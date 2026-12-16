import { readFile, rename, writeFile } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";
import { captureViews, affectedViews, initialPolicy } from "./layouts.ts";
import { createServer } from "vite";
import type { ResponsiveBones } from "boneyard-js";
import type { Specification, TreeSnapshot } from "../src/api/generated/types.gen";
import { fixture, requestId, secondAccount, workspaceId } from "./identity.ts";

const output = "src/layouts.bones.json";
const check = process.argv[2] === "--check";
const devURL = process.argv[2] === "--dev" ? process.argv[3] : undefined;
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
  await page.route("**/api" + product + "/policy", (route) =>
    route.fulfill({ json: initialPolicy }),
  );
  await page.route("**/api" + product + "/roles", (route) => route.fulfill({ json: [] }));
  await page.route("**/api" + product + "/tree", (route) => route.fulfill({ json: tree }));
  await page.route("**/api" + product + "/tree/pbis/*/specification", (route) =>
    route.fulfill({ json: draft }),
  );
}

const layouts: Record<string, ResponsiveBones> = {};
async function capture(page: Page, name: string, selector: string) {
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

async function captureWidths(page: Page, name: string, selector: string, fullWidth = false) {
  // The explorer switches to columns at 740px. Workspace content stops growing at 72rem.
  const widths = [375, 640, 740, 768, 1024, 1152, 1280];
  if (fullWidth) widths.push(1440, 1536, 1920);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await capture(page, name, selector);
  }
}

async function generate(page: Page, baseURL: string) {
  await prepare(page);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  const all = captureViews(pbis[0].id);
  const views = affectedViews(all, devURL ? process.argv.slice(4) : []);
  console.log("Capturing", views.map((view) => view.name).join(", "));
  for (const { name, destination, ready, panel, fullWidth } of views) {
    await page.goto(destination);
    await page.locator(ready).first().waitFor();
    await captureWidths(page, name, "[data-app]", fullWidth);
    if (panel) {
      if (panel.open) await page.locator(panel.open).first().click();
      await captureWidths(page, panel.name, `[data-layout="${panel.name}"]`);
    }
  }
  const previous = await readFile(output, "utf8");
  const current =
    views.length === all.length
      ? layouts
      : {
          ...(await import("../src/layouts.bones.json", { with: { type: "json" } })).default,
          ...layouts,
        };
  const next = JSON.stringify(current) + "\n";
  if (next === previous) return;
  if (check)
    throw new Error(
      "Stale Boneyard layouts. Run pnpm generate:bones in frontend and commit " + output,
    );
  const temp = output + "." + process.pid + ".tmp";
  await writeFile(temp, next);
  await rename(temp, output);
  console.log("Updated", output);
}

async function run(baseURL: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL, reducedMotion: "reduce" });
    page.on("pageerror", (error) => {
      throw error;
    });
    page.setDefaultTimeout(5000);
    await generate(page, baseURL);
  } finally {
    await browser.close();
  }
}

if (devURL) {
  await run(devURL);
} else {
  const server = await createServer({
    mode: "bones",
    server: { host: "127.0.0.1", port: 4181, strictPort: true, open: false },
  });
  try {
    await server.listen();
    await run("http://127.0.0.1:4181");
  } finally {
    await server.close();
  }
}
