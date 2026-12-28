import { delaySave } from "./delaySave";
import { captureViews } from "./layouts";
import { zProductCreate } from "../src/api/generated/zod.gen";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { ProductSummary } from "../src/api/generated/types.gen";
import { fixture, problem, requestId, secondAccount, workspaceId } from "./identity";

const home = `/workspaces/${workspaceId}`;
const path = `${home}/products`;
const name = "Northstar Labs";
const detail = `${path}/${requestId}`;

async function products(page: Page, initial: ProductSummary[] = []) {
  const state = await fixture(page);
  const items = [...initial];
  const writes: string[] = [];
  let reads = 0;
  let background = "mountains";
  await page.route(`**/api${path}`, async (route) => {
    if (!state.member) return problem(route, 404, "workspace_resource_not_found");
    if (route.request().method() === "GET") {
      reads++;
      return route.fulfill({ json: items });
    }
    const body = zProductCreate.parse(route.request().postDataJSON());
    const submitted = body.name;
    writes.push(submitted);
    if (!(await route.request().allHeaders()).cookie)
      return problem(route, 401, "authentication_required");
    if (state.role === "viewer") return problem(route, 403, "permission_denied");
    if (items.some((item) => item.name.toLowerCase() === submitted.toLowerCase()))
      return problem(route, 409, "product_name_taken");
    const product = { id: requestId, name: body.name };
    background = body.background;
    items.push(product);
    return route.fulfill({ status: 201, json: product });
  });
  await page.route(`**/api${path}/*`, (route) => {
    const product = items.find((item) =>
      route
        .request()
        .url()
        .endsWith("/" + item.id),
    );
    if (!product || !state.member) return problem(route, 404, "workspace_resource_not_found");
    return route.fulfill({ json: product });
  });
  await page.route(`**/api${path}/*/tree`, (route) =>
    route.fulfill({
      json: {
        background,
        icon: "box",
        releases: [],
        epics: [],
        features: [],
        pbis: [],
      },
    }),
  );
  return { state, items, writes, reads: () => reads };
}

async function open(page: Page) {
  await page.goto(home);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
}

async function start(page: Page) {
  await page.getByRole("button", { name: "Create product" }).click();
  await page.getByLabel("Product name").fill(name);
}
function submit(page: Page) {
  return page.getByRole("dialog").getByRole("button", { name: "Create product" }).click();
}

for (const width of [375, 750, 1280, 1440, 1920]) {
  test(
    "aligns the Products skeleton with the signed-in header at " + width,
    async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 900 });
      await products(page);
      await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
      const logo = page.locator('[data-boneyard="products"] [data-boneyard-bone]').first();
      let left = 0;
      // Measure in the browser so assertion polling cannot inflate the visible time.
      await page.addInitScript(() => {
        let mountedAt: number | undefined;
        const observer = new MutationObserver(() => {
          if (document.querySelector('[data-boneyard="products"] [data-boneyard-bone]')) {
            mountedAt ??= performance.now();
          } else if (mountedAt !== undefined) {
            performance.measure("skeleton", { start: mountedAt });
            observer.disconnect();
          }
        });
        observer.observe(document, { childList: true, subtree: true });
      });
      await page.route("**/api/auth/session", async (route) => {
        await expect(logo).toBeVisible();
        await expect(page.locator("[data-route-shell]")).toHaveCSS("opacity", "0.65");
        left = await logo.evaluate((el) => el.getBoundingClientRect().left);
        await route.fallback();
      });
      await page.goto(home);
      const image = page.locator("header img").first();
      await expect(image).toBeVisible();
      expect(
        Math.abs((await image.evaluate((el) => el.getBoundingClientRect().left)) - left),
      ).toBeLessThan(3);
      const duration = await page.evaluate(
        () => performance.getEntriesByName("skeleton")[0].duration,
      );
      expect(duration).toBeGreaterThanOrEqual(160);
      await expect(page.locator("[data-route-shell]")).toHaveCSS("opacity", "1");
    },
  );
}

for (const { name: layout, destination, message } of captureViews(requestId)) {
  test("shows the " + layout + " skeleton until the session resolves", async ({ page }) => {
    await products(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const bone = page.locator(`[data-boneyard="${layout}"] [data-boneyard-bone]`).first();
    await page.route("**/api/auth/session", async (route) => {
      await expect(page.getByText(message)).toBeVisible();
      await expect(bone).toBeVisible();
      await expect(bone).toHaveCSS("animation-name", "none");
      await expect(page.locator("[data-route-shell]")).toHaveCSS("transition-duration", "0s");
      await route.fallback();
    });
    await page.goto(destination);
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
    await expect(page.getByText(message)).toHaveCount(0);
    await expect(bone).toHaveCount(0);
  });
}

test("creates, reloads and reopens a product with keyboard focus", async ({ page }) => {
  const { writes } = await products(page);
  await open(page);
  const trigger = page.getByRole("button", { name: "Create product" });
  await expect(page.getByRole("heading", { name: "No products yet" })).toBeVisible();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Product name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  const input = page.getByLabel("Product name");
  await input.fill("   ");
  await submit(page);
  await expect(input).toHaveAccessibleDescription(/Enter a product name/);
  expect(writes).toEqual([]);
  await input.fill("  " + name + "  ");
  await expect(input).toHaveAttribute("aria-invalid", "false");
  await page.route(
    `**/api${path}`,
    async (route) => {
      const button = page.getByRole("dialog").getByRole("button", { name: "Create product" });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("aria-busy", "true");
      await expect(button.locator('[aria-hidden="true"]')).toBeVisible();
      await route.fallback();
    },
    { times: 1 },
  );
  await page.route(
    `**/api${detail}/tree`,
    async (route) => {
      await expect(page.getByText("Loading product…")).toBeVisible();
      await expect(
        page.locator('[data-boneyard="tree"] [data-boneyard-bone]').first(),
      ).toBeVisible();
      await route.fallback();
    },
    { times: 1 },
  );
  await submit(page);
  await expect(page).toHaveURL(detail);
  await expect(page.getByRole("heading", { name })).toBeFocused();
  await expect(page.getByText("Product created.")).toBeVisible();
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(page.getByText("Product created.")).toHaveCount(0);
  await page.getByRole("link", { name: "All products" }).click();
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.reload();
  await expect(page.getByText("This product has no releases yet")).toBeVisible();
  await page.getByRole("link", { name: "All products" }).click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeFocused();
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(detail);
  expect(writes).toEqual([name]);
});

test("viewers see read-only states and can open long names at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 764 });
  const { state, items } = await products(page);
  state.role = "viewer";
  await open(page);
  await expect(page.getByText(/read.only/i)).toBeVisible();
  items.push({ id: requestId, name: "P".repeat(120) });
  await page.reload();
  const link = page.getByRole("link", { name: "P".repeat(120) });
  await expect(link).toBeVisible();
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByText(/Members|administration/i)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await link.click();
  await expect(page.getByRole("heading", { name: "P".repeat(120), exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("P".repeat(120));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  state.member = false;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByText("P".repeat(120))).toHaveCount(0);
});

test("keeps a failed save editable and rejects duplicate names", async ({ page }) => {
  const { state } = await products(page, [{ id: secondAccount, name: "Atlas" }]);
  state.role = "editor";
  await open(page);
  await page.getByRole("button", { name: "New product" }).click();
  const input = page.getByLabel("Product name");
  await input.fill("atlas");
  await submit(page);
  await expect(page.getByRole("alert")).toContainText(/already/);
  await input.fill(name);
  await page.route(`**/api${path}`, (r) => problem(r, 500, "database_error"), { times: 1 });
  await submit(page);
  await expect(page.getByRole("alert")).toContainText(/could not/i);
  await expect(page.getByText("Product created.")).toHaveCount(0);
  await expect(input).toHaveValue(name);
  await expect(page.getByRole("link", { name, includeHidden: true })).toHaveCount(0);
  await submit(page);
  await expect(page).toHaveURL(detail);
});

test("refreshes after a lost response and never repeats a write", async ({ page }) => {
  const { items, reads, writes } = await products(page);
  await open(page);
  await start(page);
  const before = reads();
  await page.route(
    `**/api${path}`,
    (route) => {
      items.push({ id: requestId, name });
      return route.abort();
    },
    { times: 1 },
  );
  await submit(page);
  await expect.poll(reads).toBeGreaterThan(before);
  await expect(page.getByRole("dialog").getByRole("link", { name })).toBeVisible();
  await expect(page.getByLabel("Product name")).toHaveValue(name);
  await page.getByRole("dialog").getByRole("link", { name }).click();
  await expect(page).toHaveURL(detail);
  expect(writes).toHaveLength(0);
});

for (const mode of ["same", "different", "viewer"] as const) {
  test(`limits expired draft restoration to authorized account: ${mode}`, async ({ page }) => {
    const { state, writes } = await products(page);
    await open(page);
    await start(page);
    await page.getByText("Coast", { exact: true }).click();
    await page.context().clearCookies();
    await submit(page);
    await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
    await expect(page.getByText(state.name)).toHaveCount(0);
    await expect(page.getByLabel("Product name")).toHaveCount(0);
    if (mode === "different") state.account = secondAccount;
    if (mode === "viewer") state.role = "viewer";
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(
      page.getByRole("heading", { name: "Products", exact: true, includeHidden: true }),
    ).toBeAttached();
    expect(writes).toEqual([name]);
    if (mode === "same") {
      await expect(page.getByText(/Draft restored/)).toBeVisible();
      await expect(page.getByRole("radio", { name: /coast/i })).toBeChecked();
      await expect(page.getByLabel("Product name")).toHaveValue(name);
      await submit(page);
      await expect(page).toHaveURL(detail);
      expect(writes).toEqual([name, name]);
    } else {
      await expect(page.getByRole("dialog")).toHaveCount(0);
      if (mode === "different") {
        await page.getByRole("button", { name: "Create product" }).click();
        await expect(page.getByLabel("Product name")).toHaveValue("");
      } else await expect(page.getByRole("button", { name: "Create product" })).toHaveCount(0);
    }
  });
}

test("refreshes permissions after a denied save and conceals mismatched links", async ({
  page,
}) => {
  const { state } = await products(page);
  await open(page);
  await start(page);
  state.role = "viewer";
  await submit(page);
  await expect(page.getByText("viewer", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto(detail);
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByText(state.name)).toHaveCount(0);
});

test("reuses recent snapshots only after fresh access checks on Back", async ({ page }) => {
  const { state } = await products(page, [{ id: requestId, name }]);
  await open(page);
  const reads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) reads.push(url.pathname.slice(4));
  });
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(name);
  expect(reads).toEqual(["/auth/session", home, detail, detail + "/tree"]);
  reads.length = 0;
  await page.getByRole("button", { name: /^Account,/ }).click();
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
  expect(reads).toEqual(["/auth/session", home]);
  reads.length = 0;
  await page.goBack();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(name);
  expect(reads).toEqual(["/auth/session", home, detail]);
  state.account = secondAccount;
  reads.length = 0;
  await page.goForward();
  await expect(page.getByRole("link", { name })).toBeVisible();
  expect(reads).toEqual(["/auth/session", home, path]);
  reads.length = 0;
  await page.goBack();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(name);
  expect(reads).toEqual(["/auth/session", home, detail, detail + "/tree"]);
});

for (const outcome of ["success", "offline", "denied", "expired session"] as const) {
  test("expired product list refreshes in place on Back: " + outcome, async ({ page }) => {
    const now = Date.now();
    await page.clock.setFixedTime(now);
    await products(page, [{ id: requestId, name }]);
    await open(page);
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(name);
    await page.clock.setFixedTime(now + 16_000);
    const cached = page.getByRole("link", { name });
    const reads: string[] = [];
    page.on("request", (request) => reads.push(new URL(request.url()).pathname));
    let release = () => {};
    const refresh = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api" + path, async (route) => {
      await refresh;
      if (outcome === "expired session") return route.fulfill({ status: 401 });
      if (outcome === "denied") return problem(route, 403, "permission_denied");
      if (outcome === "offline") return route.abort();
      return route.fulfill({ json: [{ id: requestId, name: "Updated product" }] });
    });
    try {
      await page.goBack();
      await expect(cached).toBeVisible();
      await expect(page.locator("[data-loading-page]")).toHaveCount(0);
      expect(reads).toEqual(["/api/auth/session", "/api" + home, "/api" + path]);
    } finally {
      release();
    }
    if (outcome === "success") {
      await expect(page.getByRole("link", { name: "Updated product" })).toBeVisible();
    } else if (outcome === "offline") {
      await expect(
        page.getByText("Could not refresh. Showing previously loaded data."),
      ).toBeVisible();
      await expect(cached).toBeVisible();
    } else {
      await expect(
        page.getByRole("heading", { name: "Unable to load your workspace" }),
      ).toBeVisible();
      await expect(cached).toHaveCount(0);
    }
  });
}

test("active product views and workspace tabs do not start a new load", async ({ page }) => {
  await products(page, [{ id: requestId, name }]);
  await open(page);
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) calls.push(request.url());
  });
  await page.getByRole("link", { name: "Products", exact: true }).click();
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(name);
  expect(calls).toHaveLength(4);
  calls.length = 0;
  const tabs = page.getByRole("navigation", { name: "Product views" });
  for (const tab of ["Overview", "Backlog", "Sprints", "Overview"]) {
    const button = tabs.getByRole("button", { name: tab, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await button.click();
  }
  await expect(page.getByRole("heading", { name })).toBeVisible();
  expect(calls).toEqual([]);
  const homeLink = page.getByRole("link", { name: "Home", exact: true });
  await homeLink.click();
  await expect(page.getByRole("heading", { name: "Choose a workspace" })).toBeVisible();
  await homeLink.click();
  await page.getByRole("link", { name: /Design workspace/ }).click();
  await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
  expect(calls.map((url) => new URL(url).pathname)).toEqual([
    "/api/auth/session",
    "/api/auth/session",
    "/api" + home,
  ]);
});

test("Back checks product access before rendering an expired tree and refreshing it", async ({
  page,
}) => {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await products(page, [{ id: requestId, name }]);
  await open(page);
  await page.getByRole("link", { name }).click();
  await page.getByRole("link", { name: "All products" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
  await page.clock.setFixedTime(now + 16_000);
  const hierarchy = page.getByRole("navigation", { name: "Product hierarchy" });
  const reads: string[] = [];
  page.on("request", (request) => reads.push(new URL(request.url()).pathname));
  await page.route("**/api" + detail, async (route) => {
    await expect(hierarchy).toHaveCount(0);
    await route.fallback();
  });
  await page.route("**/api" + detail + "/tree", async (route) => {
    await expect(hierarchy.locator('[data-artwork="mountains"]')).toBeVisible();
    await route.fulfill({
      json: {
        background: "coast",
        icon: "box",
        releases: [],
        epics: [],
        features: [],
        pbis: [],
      },
    });
  });
  await page.goBack();
  await expect(hierarchy.locator('[data-artwork="coast"]')).toBeVisible();
  expect(reads).toEqual([
    "/api/auth/session",
    "/api" + home,
    "/api" + detail,
    "/api" + detail + "/tree",
  ]);
});

test("rechecks the product before reusing a tree when product access is lost", async ({ page }) => {
  const { items } = await products(page, [{ id: requestId, name }]);
  await open(page);
  await page.getByRole("link", { name }).click();
  await page.getByRole("link", { name: "All products" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
  items.length = 0;
  await page.route("**/api" + detail, async (route) => {
    await expect(page.getByRole("heading", { name })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Product backlog", exact: true })).toHaveCount(
      0,
    );
    await route.fallback();
  });
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
});

test("waits for current authorization before showing a previously opened tree", async ({
  page,
}) => {
  const { state } = await products(page, [{ id: requestId, name }]);
  await open(page);
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(name);
  const loaded = page.waitForResponse((response) => response.url().endsWith(home));
  await page.getByRole("link", { name: "All products" }).click();
  await loaded;
  await expect(page.getByRole("link", { name })).toBeVisible();
  state.member = false;
  await page.route(`**/api/workspaces/${workspaceId}`, async (route) => {
    await expect(page.getByRole("heading", { name })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Product backlog", exact: true })).toHaveCount(
      0,
    );
    await route.fallback();
  });
  await page.getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
});

test("retries only the read when the save and first refresh both fail", async ({ page }) => {
  const { writes } = await products(page);
  await open(page);
  await start(page);
  const methods: string[] = [];
  await page.route(
    `**/api${path}`,
    (r) => {
      methods.push(r.request().method());
      return r.abort();
    },
    { times: 2 },
  );
  await submit(page);
  const refresh = page.getByRole("button", { name: "Refresh list" });
  await expect(refresh).toBeEnabled();
  expect(methods).toEqual(["POST", "GET"]);
  await refresh.click();
  await expect(page.getByText(/refreshed list has no product/)).toBeVisible();
  await expect(page.getByLabel("Product name")).toHaveValue(name);
  expect(writes).toEqual([]);
  await submit(page);
  await expect(page).toHaveURL(detail);
  expect(writes).toEqual([name]);
});

test("creates a plain card with the keyboard and resets cancelled choices", async ({ page }) => {
  await products(page);
  await open(page);
  await start(page);
  await page.getByText("Dunes", { exact: true }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await start(page);
  const mountains = page.getByRole("radio", { name: /mountains/i });
  await expect(mountains).toBeChecked();
  await mountains.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: /blank/i })).toBeChecked();
  await submit(page);
  await expect(page).toHaveURL(detail);
  await page.reload();
  await page.getByText("Product settings", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /blank/i })).toBeChecked();
  await expect(page.locator("[data-slot=product-banner]")).toContainText(name);
  await expect(page.locator("[data-slot=product-banner] [data-artwork]")).toHaveCount(0);
});

test("long product lists scroll below workspace navigation", async ({ page }) => {
  await products(
    page,
    Array.from({ length: 40 }, (_, index) => ({
      id: crypto.randomUUID(),
      name: "Product " + index,
    })),
  );
  await open(page);
  const last = page.getByRole("link", { name: "Product 39" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  expect(await page.getByRole("main").evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("the directory shows the configured icon and a single owner summary on demand", async ({
  page,
}) => {
  const { state } = await products(page, [{ id: requestId, name, icon: "chef" }]);
  state.role = "owner";
  await page.route(`**/api${home}/members`, (r) =>
    r.fulfill({ json: [{ id: state.account, name: "Alex", role: "owner" }] }),
  );
  await page.route(`**/api${detail}/roles`, (r) => r.fulfill({ json: [] }));
  await open(page);
  await expect(
    page.getByRole("link", { name, exact: true }).locator('[data-icon="chef"]'),
  ).toBeVisible();
  await expect(page.getByText(/Resume backlog/)).toHaveCount(0);
  const trigger = page.getByRole("button", { name: "Actions for " + name });
  await trigger.press("Enter");
  await page.getByRole("button", { name: "Manage access", exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Access to " + name });
  await expect(dialog.getByText(/All product responsibilities inherited/)).toHaveCount(1);
  await expect(dialog.getByRole("table")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(trigger).toBeFocused();
});

async function roleDirectory(page: Page) {
  const { state } = await products(page, [{ id: requestId, name }]);
  state.role = "owner";
  const attempts: string[] = [];
  const assigned = new Set<string>();
  await page.route(`**/api${home}/members`, (route) =>
    route.fulfill({ json: [{ id: secondAccount, name: "Leo Park", role: "editor" }] }),
  );
  await page.route(`**/api${detail}/roles`, (route) =>
    route.fulfill({ json: Array.from(assigned, (role) => ({ member_id: secondAccount, role })) }),
  );
  await page.route(`**/api${detail}/roles/${secondAccount}/*`, (route) => {
    const role = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    attempts.push(route.request().method() + " " + role);
    if (!state.freshlyVerified) return problem(route, 403, "fresh_authentication_required");
    if (route.request().method() === "PUT") assigned.add(role);
    else if (route.request().method() === "DELETE") assigned.delete(role);
    return route.fulfill({ status: 204 });
  });
  await open(page);
  await page.getByRole("button", { name: "Actions for " + name }).click();
  await page.getByRole("button", { name: "Manage access", exact: true }).click();
  return { state, attempts };
}

test("loads roles inside the selected product without replacing the page", async ({ page }) => {
  await products(page, [{ id: requestId, name }]);
  await open(page);
  const toggle = page.getByRole("button", {
    name: "Actions for " + name,
    includeHidden: true,
  });
  const placeholder = page.locator('[data-boneyard="roles"]');
  let top = 0;
  const skeleton = page.locator('[data-boneyard="roles"] [data-boneyard-bone]').first();
  await page.route(`**/api${detail}/roles`, async (route) => {
    await expect(toggle).toHaveAttribute("aria-busy", "true");
    await expect(skeleton).toBeVisible();
    top = await placeholder.evaluate((el) => el.getBoundingClientRect().top);
    await expect(
      page.getByRole("heading", { name: "Products", exact: true, includeHidden: true }),
    ).toBeVisible();
    await route.fulfill({ json: [] });
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Manage access", exact: true }).click();
  await expect(skeleton).toHaveCount(0);
  expect(
    await page.locator('[data-layout="roles"]').evaluate((el) => el.getBoundingClientRect().top),
  ).toBe(top);
});

test("role changes require explicit resubmission after passkey verification", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 764 });
  const { state, attempts } = await roleDirectory(page);
  const table = page.getByRole("table", { name: "Product role assignments" });
  await table.getByRole("button", { name: "Member" }).press("Enter");
  await expect(table.getByRole("columnheader", { name: "Member" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const developer = page.getByRole("checkbox", { name: "Developer" });
  state.freshlyVerified = false;
  await developer.click();
  await expect(page.getByRole("alert")).toContainText("Verify your passkey");
  await expect(developer).not.toBeChecked();
  await expect(developer).toBeDisabled();
  await page.getByRole("button", { name: "Verify with a passkey" }).click();
  await expect(page.getByText(/Passkey verified/)).toBeVisible();
  await expect(developer).toBeEnabled();
  await expect(developer).not.toBeChecked();
  expect(attempts).toEqual(["PUT developer"]);
  await developer.click();
  await expect(developer).toBeChecked();
  expect(attempts).toEqual(["PUT developer", "PUT developer"]);
});

test("Owners stack and revoke responsibilities for one product", async ({ page }) => {
  await roleDirectory(page);
  const developer = page.getByRole("checkbox", { name: "Developer" });
  await developer.click();
  await expect(developer).toBeChecked();
  await page.getByRole("checkbox", { name: "Verifier" }).click();
  await expect(page.getByText(/Verify criteria with evidence/)).toBeVisible();
  await expect(page.getByText(/Start, record and submit/)).toBeVisible();
  await developer.click();
  await expect(developer).not.toBeChecked();
  await expect(page.getByText(/Start, record and submit/)).toHaveCount(0);
  await expect(page.getByText(/Verify criteria with evidence/)).toBeVisible();
});

test("Editors can see their combined roles without administration controls", async ({ page }) => {
  const { state } = await products(page, [{ id: requestId, name }]);
  state.role = "editor";
  await page.route(`**/api${detail}/roles/me`, (route) =>
    route.fulfill({ json: ["technical_reviewer", "product_approver"] }),
  );
  await open(page);
  await page.getByRole("button", { name: "Actions for " + name }).click();
  await page.getByRole("button", { name: "My access", exact: true }).click();
  await expect(page.getByText("Technical reviewer")).toBeVisible();
  await expect(page.getByText("Product approver")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("a confirmed grant retries a failed roles read without repeating the write", async ({
  page,
}) => {
  const { attempts } = await roleDirectory(page);
  const developer = page.getByRole("checkbox", { name: "Developer" });
  await expect(developer).toBeVisible();
  await page.route(`**/api${detail}/roles`, (route) => route.abort(), { times: 1 });
  await developer.click();
  await expect(page.getByText("Saved, but the latest data couldn't be loaded.")).toBeVisible();
  await expect(page.getByText("Product role granted.")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(developer).toBeChecked();
  expect(attempts).toEqual(["PUT developer"]);
});

test("closing access keeps the failed refresh actionable without replaying the grant", async ({
  page,
}) => {
  const { attempts } = await roleDirectory(page);
  await page.route(`**/api${detail}/roles`, (route) => route.abort(), { times: 1 });
  await page.getByRole("checkbox", { name: "Developer" }).click();
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const read = page.waitForResponse(
    (response) => response.url().endsWith(detail + "/roles") && response.ok(),
  );
  await retry.click();
  await read;
  expect(attempts).toEqual(["PUT developer"]);
});

test("a denied grant removes the directory after downgrade", async ({ page }) => {
  const { state, attempts } = await roleDirectory(page);
  const developer = page.getByRole("checkbox", { name: "Developer" });
  await expect(developer).toBeVisible();
  state.role = "editor";
  await page.route(`**/api${detail}/roles/${secondAccount}/*`, (route) =>
    problem(route, 403, "permission_denied"),
  );
  await page.route(`**/api${detail}/roles/me`, (route) => route.fulfill({ json: [] }));
  await developer.click();
  await expect(developer).toHaveCount(0);
  await page.getByRole("button", { name: "Actions for " + name }).click();
  await page.getByRole("button", { name: "My access", exact: true }).click();
  await expect(page.getByText("No additional responsibilities.")).toBeVisible();
  await expect(page.getByText("Leo Park")).toHaveCount(0);
  expect(attempts).toEqual([]);
});

test("opens product roles lazily and shares one recent member list", async ({ page }) => {
  const { state } = await products(page, [
    { id: requestId, name },
    { id: crypto.randomUUID(), name: "Other" },
  ]);
  state.role = "owner";
  let members = 0;
  let grants = 0;
  await page.route(`**/api${home}/members`, (route) => {
    members++;
    return route.fulfill({ json: [] });
  });
  await page.route(`**/api${path}/*/roles`, (route) => {
    grants++;
    return route.fulfill({ json: [] });
  });
  await open(page);
  const toggles = page.getByRole("button", { name: /Actions for/, includeHidden: true });
  await expect(toggles).toHaveCount(2);
  expect([members, grants]).toEqual([0, 0]);
  for (const toggle of await toggles.all()) {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Manage access", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
  }
  expect([members, grants]).toEqual([1, 2]);
});

test("reconciles an unacknowledged grant without replay or confirmation", async ({ page }) => {
  await roleDirectory(page);
  const developer = page.getByRole("checkbox", { name: "Developer" });
  await expect(developer).not.toBeChecked();
  let writes = 0;
  await page.route(`**/api${detail}/roles/${secondAccount}/*`, (route) => {
    writes++;
    return route.abort();
  });
  await page.route(`**/api${detail}/roles`, (route) =>
    route.fulfill({ json: [{ member_id: secondAccount, role: "developer" }] }),
  );
  await developer.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(developer).toBeChecked();
  await expect(page.getByText("Product role granted.")).toHaveCount(0);
  expect(writes).toBe(1);
});

test("back navigation checks the session before restoring private data", async ({ page }) => {
  await products(page, [{ id: requestId, name }]);
  await open(page);
  await page.getByRole("link", { name }).click();
  await page.getByRole("link", { name: "All products" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();
  await page.context().clearCookies();
  await page.route("**/api/auth/session", async (route) => {
    await expect(page.getByRole("heading", { name })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Product backlog", exact: true })).toHaveCount(
      0,
    );
    await route.fallback();
  });
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Sign in to Product Tree" })).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
});

for (const appearance of ["light", "dark"]) {
  test(
    "keeps product creation readable and keyboard accessible in " + appearance,
    async ({ page }) => {
      await products(page);
      await open(page);
      await page.getByRole("button", { name: /Account,/ }).click();
      const theme = page.getByRole("combobox", { name: "Appearance" });
      await theme.selectOption(appearance);
      await theme.press("Escape");
      const trigger = page.getByRole("button", { name: "Create product" });
      await trigger.press("Enter");
      const dialog = page.getByRole("dialog");
      const input = dialog.getByLabel("Product name");
      await expect(input).toBeFocused();
      const dark = appearance === "dark";
      await expect(dialog).toHaveCSS(
        "background-color",
        dark ? "rgb(23, 38, 56)" : "rgb(255, 255, 255)",
      );
      await expect(input).toHaveCSS("color", dark ? "rgb(237, 244, 252)" : "rgb(17, 45, 54)");
      const action = dialog.getByRole("button", { name: "Create product" });
      await input.fill("   ");
      await action.click();
      await expect(input).toHaveAccessibleDescription(/Enter a product name/);
      if (dark) await expect(dialog.getByRole("alert")).toHaveCSS("color", "rgb(255, 169, 175)");
      await input.fill(name);
      await expect(action).toBeEnabled();
      await action.hover();
      await expect(action).toHaveCSS(
        "background-color",
        dark ? "rgb(145, 245, 222)" : "rgb(6, 76, 59)",
      );
      const pending = delaySave();
      await page.route(
        `**/api${path}`,
        async (route) => {
          await pending.promise;
          await problem(route, 500, "database_error");
        },
        { times: 1 },
      );
      await action.click();
      try {
        await expect(action).toBeDisabled();
        await expect(action).toHaveAttribute("aria-busy", "true");
      } finally {
        pending.resolve();
      }
      await expect(action).toBeEnabled();
      await expect(input).toHaveValue(name);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    },
  );
}

test("keeps product navigation in the header and switches products with the keyboard", async ({
  page,
}) => {
  const { state } = await products(page, [
    { id: requestId, name },
    { id: secondAccount, name: "Field notes" },
  ]);
  await open(page);
  await page.getByRole("link", { name }).click();
  const header = page.getByRole("banner");
  const backlog = header.getByRole("button", { name: "Backlog", exact: true });
  await backlog.click();
  await expect(backlog).toHaveAttribute("aria-pressed", "true");
  await expect(header.getByRole("link", { name: "Members" })).toHaveCount(0);
  const workspace = header.getByRole("button", { name: /^Account,/ });
  await workspace.click();
  await expect(header.getByRole("link", { name: "Members" })).toBeVisible();
  const menu = header.getByRole("navigation", { name: "Workspace" });
  await expect(menu.locator("[aria-current]")).toHaveCount(0);
  const rows = await menu
    .getByRole("link")
    .evaluateAll((links) => links.map((el) => el.getBoundingClientRect()));
  expect(rows).toHaveLength(3);
  expect(rows[1].top).toBeGreaterThanOrEqual(rows[0].bottom);
  expect(rows[2].top).toBeGreaterThanOrEqual(rows[1].bottom);
  await page.keyboard.press("Escape");
  await expect(header.getByRole("button", { name: /Switch product,/ })).toHaveCount(0);
  const card = page.locator("[data-slot=product-banner]");
  const picker = card.getByRole("button", { name: /Switch product,/ });
  const views = page.getByRole("button", { name: /^Views\b/ });
  await views.click();
  await page.getByRole("button", { name: "Blocked", exact: true }).click();
  await views.click();
  await page.getByLabel("View name").fill("Waiting on checkout");
  await page.getByRole("button", { name: "Save view" }).click();
  await expect(views).toHaveAccessibleName("Views, active view Waiting on checkout");
  await picker.press("Enter");
  await card.getByRole("link", { name: "Field notes" }).press("Enter");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Field notes");
  await expect(header.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goBack();
  await expect(backlog).toHaveAttribute("aria-pressed", "true");
  await expect(picker).toContainText(name);
  await expect(views).toHaveAccessibleName("Views");
  await views.click();
  await expect(page.getByRole("button", { name: /Waiting on checkout/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  state.role = "viewer";
  await page.reload();
  await workspace.click();
  await expect(header.getByRole("link", { name: "Products", exact: true })).toBeVisible();
  await expect(header.getByRole("link", { name: "Members" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: "Settings" })).toHaveCount(0);
});

test("directory remembers sprint mode separately per account and product and honors history", async ({
  page,
}) => {
  const { state } = await products(page, [
    { id: requestId, name },
    { id: secondAccount, name: "Field notes" },
  ]);
  const sprint = { id: crypto.randomUUID(), name: "Delivery", pbi_ids: [] };
  const sprints = [{ ...sprint, id: crypto.randomUUID(), name: "Alpha" }, sprint];
  await page.route("**/api" + detail + "/tree", (route) =>
    route.fulfill({
      json: {
        background: "mountains",
        icon: "box",
        releases: [],
        epics: [],
        features: [],
        pbis: [],
        sprints,
      },
    }),
  );
  await open(page);
  const enter = () => page.getByRole("link", { name, exact: true }).click();
  const directory = () => page.getByRole("link", { name: "All products" }).click();
  const button = (label: string) => page.getByRole("button", { name: label, exact: true });
  await enter();
  await expect(page).toHaveURL(detail);
  await expect(button("Overview")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Overview");
  await button("Sprints").click();
  const picker = page.getByLabel("Selected sprint");
  await picker.selectOption(sprint.id);
  await button("Board").click();
  await button("Planning").click();
  await directory();
  await page.getByRole("link", { name: "Field notes" }).click();
  await expect(page).toHaveURL(path + "/" + secondAccount);
  await directory();
  await enter();
  await expect(picker).toHaveValue(sprint.id);
  await expect(button("Planning")).toHaveAttribute("aria-pressed", "true");
  await button("Board").click();
  await expect(page.getByRole("region", { name: "Sprint work" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Sprint work" })).toBeVisible();
  await page.goto(detail);
  await expect(button("Overview")).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page.getByRole("region", { name: "Sprint work" })).toBeVisible();
  await page.goForward();
  await expect(button("Overview")).toHaveAttribute("aria-pressed", "true");
  await directory();
  await expect(
    page.getByRole("link", { name, exact: true }).getByText("Resume overview"),
  ).toBeVisible();
  await enter();
  await expect(page).toHaveURL(detail);
  state.account = secondAccount;
  await directory();
  await enter();
  await expect(page).toHaveURL(detail);
  await expect(button("Overview")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Overview");
  await button("Sprints").click();
  await picker.selectOption(sprint.id);
  await directory();
  sprints.pop();
  await page.reload();
  await enter();
  await expect(picker).toHaveValue("");
  await expect(page.getByText(/sprint is unavailable/)).toBeVisible();
});

test("blocked storage still allows first entry and explicit overview links", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    }),
  );
  await products(page, [{ id: requestId, name }]);
  await open(page);
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(detail);
  await page.goto(detail + "#product");
  await expect(page.getByRole("heading", { name })).toBeVisible();
});

test("restores a bookmarked branch, identifies removed scope and recovers from malformed storage", async ({
  page,
}) => {
  await products(page, [{ id: requestId, name }]);
  const epics = [{ id: crypto.randomUUID(), name: "Ordering", release_ids: [] }];
  const hash = "#product/epic/" + epics[0].id;
  await page.route("**/api" + detail + "/tree", (route) =>
    route.fulfill({
      json: { background: "mountains", icon: "box", releases: [], epics, features: [], pbis: [] },
    }),
  );
  await open(page);
  await page.goto(detail + "?view=backlog" + hash);
  await expect(page.getByRole("button", { name: "Clear branch Ordering" })).toBeVisible();
  const directory = () => page.getByRole("link", { name: "All products" }).click();
  const enter = () => page.getByRole("link", { name, exact: true }).click();
  await directory();
  await expect(page.getByText("Resume backlog")).toBeVisible();
  await enter();
  await expect(page).toHaveURL(detail + "?view=backlog" + hash);
  await directory();
  epics.pop();
  await page.reload();
  await enter();
  await expect(page.getByText(/That path is unavailable/)).toBeVisible();
  await page.getByRole("button", { name: "Show whole product" }).click();
  await expect(page.getByRole("heading", { name: "Product backlog" })).toBeVisible();
  await directory();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((candidate) =>
      candidate.startsWith("product-tree.entry."),
    );
    if (!key) throw new Error("Missing stored entry");
    localStorage.setItem(key, "{");
  });
  await page.reload();
  await enter();
  await expect(page).toHaveURL(detail);
});

test("the product header opens the existing creation dialog and respects cancellation", async ({
  page,
}) => {
  const { writes } = await products(page, [{ id: requestId, name }]);
  await open(page);
  await page.goto(detail);
  await page.getByRole("button", { name: "Create work" }).click();
  await page.getByRole("link", { name: "New product" }).click();
  await expect(page.getByLabel("Product name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(home);
  await page.reload();
  await expect(page.getByRole("button", { name: "New product" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("the directory restores Releases and narrow product controls remain distinct", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await products(page, [{ id: requestId, name }]);
  await open(page);
  const enter = () => page.getByRole("link", { name, exact: true }).click();
  await enter();
  const tab = page.getByRole("button", { name: "Releases", exact: true });
  await tab.click();
  await page.getByRole("link", { name: "All products" }).click();
  await enter();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  const switcher = page.getByRole("button", { name: /Switch product,/ });
  const views = page.getByRole("navigation", { name: "Product views" });
  await expect(views.getByRole("button")).toHaveText([
    "Overview",
    "Backlog",
    "Releases",
    "Sprints",
  ]);
  await expect(switcher).toBeHidden();
  await page.getByRole("button", { name: "Explorer", exact: true }).click();
  await expect(switcher).toBeInViewport({ ratio: 1 });
  await switcher.click();
  await expect(page.getByRole("list", { name: "Products" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(switcher).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(switcher).toBeHidden();
  await expect(page.getByRole("button", { name: "Create work" })).toBeInViewport({ ratio: 1 });
});

test("keeps product navigation centered between long names", async ({ page, baseURL }) => {
  const { state } = await products(page, [{ id: requestId, name: "P".repeat(120) }]);
  state.name = "W".repeat(120);
  state.displayName = "A".repeat(120);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  await page.goto(detail + "?view=backlog");
  const views = page.getByRole("navigation", { name: "Product views" });
  await expect(views).toBeVisible();
  for (const width of [320, 640, 1024, 1200, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    const bounds = await views.evaluate((el) => el.getBoundingClientRect());
    const brand = await page
      .getByRole("link", { name: "Home", exact: true })
      .evaluate((el) => el.getBoundingClientRect());
    const account = await page
      .getByRole("button", { name: /^Account,/ })
      .evaluate((el) => el.getBoundingClientRect());
    expect(account.width).toBeGreaterThan(180);
    expect(brand.right).toBeLessThan(account.left);
    expect(Math.abs(bounds.left + bounds.width / 2 - width / 2)).toBeLessThan(1);
    if (width >= 1024) {
      expect(bounds.left).toBeGreaterThan(brand.right);
      expect(bounds.right).toBeLessThan(account.left);
    } else {
      expect(bounds.top).toBeGreaterThanOrEqual(account.bottom);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("keeps the explorer card height and controls stable while resizing", async ({
  page,
  baseURL,
}) => {
  await products(page, [{ id: requestId, name: "P".repeat(120) }]);
  await page.context().addCookies([{ url: baseURL, name: "pt_session", value: "browser" }]);
  await page.goto(detail);
  const divider = page.getByRole("slider", { name: "Explorer width" });
  const banner = page.locator("[data-slot=product-banner]");
  for (const key of ["Home", "End"]) {
    await divider.press(key);
    const bounds = await banner.evaluate((el) => el.getBoundingClientRect());
    expect(bounds.right).toBeLessThan(
      await divider.evaluate((el) => el.getBoundingClientRect().left),
    );
    expect(bounds.height).toBe(108);
    const toggle = await banner
      .getByRole("button")
      .last()
      .evaluate((el) => el.getBoundingClientRect());
    expect(toggle.right).toBeCloseTo(bounds.right);
    expect(toggle.width).toBeGreaterThanOrEqual(40);
    expect(await banner.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
      Math.ceil(bounds.width),
    );
  }
});

test.describe("touch recovery", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("recover a whole product from an empty workspace after reload", async ({ page }) => {
    const { items, state } = await products(page);
    const record = {
      id: crypto.randomUUID(),
      root: { kind: "product", name, id: requestId },
      state: "archived",
      count: 3,
      product_id: requestId,
    };
    await page.route("**/api" + home + "/recovery", (route) =>
      route.fulfill({ json: items.length ? [] : [record] }),
    );
    await page.route("**/api" + home + "/recovery/" + record.id, (route) => {
      expect(route.request().method()).toBe("PUT");
      items.push({ name, id: requestId });
      return route.fulfill({ status: 204 });
    });
    await open(page);
    await page.reload();
    const launch = page.getByRole("button", { name: "Archive & trash" });
    await launch.tap();
    const modal = page.getByRole("dialog", { name: "Archive & trash" });
    await modal.getByRole("button", { name: "Restore " + name }).tap();
    await expect(modal).toContainText("No archived items");
    await modal.getByRole("button", { name: "Close" }).tap();
    await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
    state.role = "viewer";
    await page.reload();
    await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
    await expect(launch).toHaveCount(0);
  });
});

test("workspace recovery refreshes a recently visited product immediately", async ({ page }) => {
  await products(page, [{ id: requestId, name }]);
  const epic = { name: "Restored orders", id: crypto.randomUUID(), release_ids: [] };
  const record = {
    id: crypto.randomUUID(),
    root: { kind: "epic", id: epic.id, name: epic.name },
    state: "trashed",
    path: [name],
    product_id: requestId,
    count: 0,
  };
  let restored = false;
  await page.route("**/api" + detail + "/tree", (route) =>
    route.fulfill({
      json: {
        background: "mountains",
        icon: "box",
        releases: [],
        epics: restored ? [epic] : [],
        features: [],
        pbis: [],
      },
    }),
  );
  await page.route("**/api" + home + "/recovery", (route) =>
    route.fulfill({ json: restored ? [] : [record] }),
  );
  await page.route("**/api" + home + "/recovery/" + record.id, (route) => {
    restored = true;
    return route.fulfill({ status: 204 });
  });
  await open(page);
  const productLink = page.getByRole("link", { name: new RegExp(name) });
  await productLink.click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "All products" }).click();
  await page.getByRole("button", { name: "Archive & trash" }).click();
  await page.getByRole("button", { name: "Restore " + epic.name }).click();
  await expect(page.getByText("No trashed items.")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await productLink.click();
  await expect(page.locator("[data-product-body]")).toContainText(epic.name);
});
