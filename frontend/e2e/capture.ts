import { readFile, rename, writeFile } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";
import { prepareLayouts, affectedViews } from "./layouts.ts";
import { createServer } from "vite";
import type { ResponsiveBones } from "boneyard-js";

const output = "src/layouts.bones.json";
const check = process.argv[2] === "--check";
const devURL = process.argv[2] === "--dev" ? process.argv[3] : undefined;
const regions = {
  header: "[data-app] > header",
  explorer: "[data-app] aside",
  navigation: "[data-product-navigation]",
  body: "[data-product-body]",
};
type ProductBones = Record<keyof typeof regions, ResponsiveBones>;
const layouts: Record<string, ResponsiveBones | ProductBones> = {};

async function capture(
  page: Page,
  name: string,
  selector: string,
  target: ResponsiveBones,
  width: number,
) {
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
  // A fixed-width region can remain identical across several viewport breakpoints.
  const previous = Object.values(target.breakpoints).at(-1);
  if (previous && JSON.stringify(previous) === JSON.stringify(result)) return;
  target.breakpoints[width] = result;
}

const widths = [
  320, 360, 375, 390, 414, 640, 739, 740, 750, 768, 820, 900, 1024, 1152, 1280, 1440, 1536, 1920,
];
async function captureWidths(page: Page, name: string, selector: string) {
  const target: ResponsiveBones = { breakpoints: {} };
  layouts[name] = target;
  for (const width of widths) {
    // Only inline panels have a bounded container.
    if (selector !== "[data-app]" && width > 1280) continue;
    await page.setViewportSize({ width, height: 900 });
    await capture(page, name, selector, target, width);
  }
}

async function captureProduct(page: Page, name: string) {
  const parts: ProductBones = {
    header: { breakpoints: {} },
    explorer: { breakpoints: {} },
    navigation: { breakpoints: {} },
    body: { breakpoints: {} },
  };
  layouts[name] = parts;
  for (const width of widths) {
    // Capture the natural stacked explorer height. CSS applies the 40% cap at runtime.
    await page.setViewportSize({ width, height: width < 740 ? 1600 : 900 });
    for (const region of ["header", "explorer", "navigation", "body"] as const) {
      // The folded Explorer includes mobile navigation.
      if (region === "navigation" && width < 740) continue;
      await capture(page, name, regions[region], parts[region], width);
    }
  }
}

async function generate(page: Page, baseURL: string) {
  const all = await prepareLayouts(page);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  const views = affectedViews(all, devURL ? process.argv.slice(4) : []);
  console.log("Capturing", views.map((view) => view.name).join(", "));
  for (const { name, destination, ready, panel, fullWidth } of views) {
    await page.goto(destination);
    await page.locator(ready).first().waitFor();
    if (fullWidth) await captureProduct(page, name);
    else await captureWidths(page, name, "[data-app]");
    if (panel) {
      if (panel.beforeOpen) await page.locator(panel.beforeOpen).click();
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
