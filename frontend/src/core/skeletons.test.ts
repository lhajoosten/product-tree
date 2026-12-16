import type { FileRoutesByFullPath } from "../routeTree.gen";
import { expect, test } from "vitest";
import { createAppRouter } from "./router";
import { skeletons, findSkeleton, isRegisteredPath, type SkeletonRoute } from "./skeletons";
import layouts from "../layouts.bones.json";

test("only synchronous routes can opt out of skeletons", () => {
  const coverage: Record<keyof FileRoutesByFullPath, SkeletonRoute | null> = skeletons;
  const router = createAppRouter();
  expect(Object.keys(coverage).sort()).toEqual(Object.keys(router.routesByPath).sort());
  for (const [path, route] of Object.entries(skeletons)) {
    if (route || !isRegisteredPath(path)) continue;
    const page = router.routesByPath[path];
    expect(page.options.loader).toBeUndefined();
    expect(page.options.beforeLoad).toBeUndefined();
  }
});

test("each registered example selects its own layout and every layout has one capture", () => {
  const names: string[] = [];
  for (const [path, route] of Object.entries(skeletons)) {
    if (!route) continue;
    for (const view of [{ ...route.defaultView, example: "" }, ...route.variants]) {
      const url = new URL(path + view.example, "http://localhost");
      expect(findSkeleton(path, url.search, url.hash.slice(1))?.name).toBe(view.name);
      names.push(view.name);
      if (view.panel) names.push(view.panel.name);
    }
  }
  expect(names.sort()).toEqual(Object.keys(layouts).sort());
});
