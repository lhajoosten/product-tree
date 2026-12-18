import type { Page } from "@playwright/test";
import type { PolicyVersion, Specification, TreeSnapshot } from "../src/api/generated/types.gen";
import { skeletons } from "../src/core/skeletons.ts";
import { fixture, requestId, secondAccount, workspaceId } from "./identity.ts";

export function captureViews(pbiId: string) {
  return Object.entries(skeletons).flatMap(([path, route]) => {
    if (!route) return [];
    const base = path.replace("$workspaceId", workspaceId).replace("$productId", requestId);
    return [
      {
        ...route.defaultView,
        fullWidth: route.fullWidth,
        destination: base,
        message: route.message,
      },
      ...route.variants.map((view) => ({
        ...view,
        fullWidth: route.fullWidth,
        destination: base + view.example.replace("$pbiId", pbiId),
        message: route.message,
      })),
    ];
  });
}

export function affectedViews(views: ReturnType<typeof captureViews>, files: string[]) {
  // Shared styles, new modules, registry and fixture changes can affect any page.
  if (!files.length || files.some((file) => !views.some((view) => view.sources?.includes(file))))
    return views;
  return views.filter((view) => files.some((file) => view.sources?.includes(file)));
}

export const initialPolicy = {
  revision: 0,
  rules: {
    estimate: "optional",
    review: "required",
    criteria: "before_execution",
    verification: "manual_or_automated",
    separation: "solo",
    pull_requests: "code_changes",
    approvals: 1,
    release_authorizations: 1,
  },
} satisfies PolicyVersion;

export async function prepareLayouts(page: Page) {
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
  await page.route("**/api" + product + "/tree/pbis/*/execution", (route) =>
    route.fulfill({
      json: {
        version: 0,
        spec_revision: draft.revision,
        parent: { stage: "draft", task_id: null, actions: [] },
        tasks: [],
        history: [],
      },
    }),
  );
  await page.route("**/api" + product + "/tree/pbis/*/specification", (route) =>
    route.fulfill({ json: draft }),
  );

  return captureViews(pbis[0].id);
}
