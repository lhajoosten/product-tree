import { expect, test } from "vitest";
import type { TreeSnapshot } from "../api/generated/types.gen";
import { hierarchy, trail } from "./hierarchy";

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
    { id: "paid", name: "Pay", feature_id: "f", release_id: "a" },
    { id: "later", name: "Refund", feature_id: "f", release_id: null },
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
