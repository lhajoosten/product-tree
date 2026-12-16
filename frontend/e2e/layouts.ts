import type { PolicyVersion } from "../src/api/generated/types.gen";
import { skeletons } from "../src/core/skeletons.ts";
import { requestId, workspaceId } from "./identity.ts";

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
