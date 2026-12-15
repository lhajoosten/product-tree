import { expect, test } from "vitest";
import type { TreeSnapshot } from "../api/generated/types.gen";
import { backlogItems, hierarchy, trail, selectionKey } from "./hierarchy";

const product = { id: "p", name: "Kitchen" };
const tree: TreeSnapshot = {
  background: "mountains",
  icon: "chef",
  releases: [
    { id: "a", name: "First" },
    { id: "b", name: "Next" },
  ],
  epics: [{ id: "e", name: "Orders", release_ids: ["a", "b"] }],
  features: [{ id: "f", name: "Checkout", epic_id: "e", release_ids: ["a", "b"] }],
  pbis: [
    { id: "paid", priority: 1, name: "Pay", feature_id: "f", release_id: "a" },
    { id: "later", priority: 2, name: "Refund", feature_id: "f", release_id: null },
  ],
};

test("shared features keep zero-count scopes and never duplicate their PBIs", () => {
  const root = hierarchy(product, tree, false);
  expect(root.count).toBe(2);
  expect(root.children.map((r) => r.count)).toEqual([1, 0, 1]);
  expect(trail(root, "b/feature/f").map((n) => n.id)).toEqual(["p", "b", "e", "f"]);
  expect(trail(root, "b/pbi/paid")).toEqual([]);
  expect(trail(root, "unscheduled/pbi/later").map((n) => n.id)).toEqual([
    "p",
    "unscheduled",
    "e",
    "f",
    "later",
  ]);
  const all = hierarchy(product, tree, true);
  expect(all.count).toBe(2);
  expect(
    trail(all, "product/feature/f")
      .at(-1)
      ?.children.map((n) => n.id),
  ).toEqual(["paid", "later"]);
});

test("old PBI bookmarks follow the item while scoped queries stay strict", () => {
  expect(selectionKey(tree, "b/pbi/paid")).toBe("a/pbi/paid");
  expect(selectionKey(tree, "a/pbi/later")).toBe("unscheduled/pbi/later");
  expect(selectionKey(tree, "unscheduled/pbi/paid")).toBe("a/pbi/paid");
  expect(selectionKey(tree, "product/pbi/paid")).toBe("product/pbi/paid");
  expect(selectionKey(tree, "b/feature/f")).toBe("b/feature/f");
  expect(selectionKey(tree, "a/pbi/missing")).toBe("a/pbi/missing");
});

test("backlog filters before ranking and keeps zero-count branches empty", () => {
  const root = hierarchy(product, tree, false);
  const scoped = trail(root, "a/epic/e").at(-1);
  const empty = trail(root, "b/feature/f").at(-1);
  if (!scoped || !empty) throw new Error("Missing branch");
  expect(backlogItems(tree, root).map((p) => p.id)).toEqual(["later", "paid"]);
  expect(backlogItems(tree, scoped).map((p) => p.id)).toEqual(["paid"]);
  expect(backlogItems(tree, empty)).toEqual([]);
  expect(backlogItems(tree, undefined)).toEqual([]);
});
