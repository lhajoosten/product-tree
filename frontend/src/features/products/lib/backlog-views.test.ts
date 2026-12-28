import { expect, test } from "vitest";
import type { TreeSnapshot } from "@/api/generated/types.gen";
import { filterBacklog } from "./backlog-views";

const tree: TreeSnapshot = {
  background: "mountains",
  icon: "chef",
  releases: [],
  epics: [{ id: "e", name: "Orders", release_ids: [] }],
  features: [{ id: "f", name: "Checkout", epic_id: "e", release_ids: [] }],
  pbis: [
    {
      id: "card",
      name: "Card",
      stage: "in_review",
      priority: 4,
      feature_id: "f",
      release_id: null,
    },
    {
      id: "cash",
      name: "Cash",
      stage: "implemented",
      priority: 3,
      feature_id: "f",
      release_id: null,
    },
    {
      id: "invoice",
      name: "Invoice",
      stage: "in_review",
      priority: 2,
      feature_id: "f",
      release_id: null,
    },
    { id: "closed", name: "Refund", stage: "done", priority: 1, feature_id: "f", release_id: null },
  ],
};
const reference = (id: string) => "P-" + id;

test("review uses the PBI stage, scope and search while preserving the original ranked rows", () => {
  const criteria = { view: "Needs review", text: " CHECKOUT " } as const;
  const [card, cash, invoice] = tree.pbis;
  const all = filterBacklog(tree, tree.pbis, criteria, reference);
  expect(all.items).toEqual([card, invoice]);
  expect(all.items[0]).toBe(card);
  expect(all.counts).toMatchObject({ Open: 3, All: 4, Blocked: 0, "Needs review": 2 });
  expect(filterBacklog(tree, [card, cash], criteria, reference).items).toEqual([card]);
  const query = filterBacklog(tree, tree.pbis, { ...criteria, text: "p-inv" }, reference);
  expect(query.items).toEqual([invoice]);
  expect(query.counts["Needs review"]).toBe(1);
});

test("only open PBIs with unresolved blockers on known tasks appear, once per PBI", () => {
  const tasks = tree.pbis.map((item) => ({ id: item.id + "-task", pbi_id: item.id, name: "Test" }));
  const blockers = [...tasks.map((task) => task.id), "missing", tasks[0].id].map((task_id, i) => ({
    task_id,
    id: "blocker-" + i,
    actor_id: "author",
    created_at: "2026-01-01",
    text: "Waiting for fixtures",
    resolution: null,
    resolved_by: null,
    resolved_at: task_id === "invoice-task" ? "2026-01-02" : null,
  }));
  const snapshot = { ...tree, tasks, blockers };
  const criteria = { view: "Blocked", text: "" } as const;
  const result = filterBacklog(snapshot, tree.pbis, criteria, reference);
  expect(result.items.map((p) => p.id)).toEqual(["card", "cash"]);
  expect(result.counts.Blocked).toBe(2);
  expect(filterBacklog(snapshot, tree.pbis.slice(1), criteria, reference).counts.Blocked).toBe(1);
  expect(
    filterBacklog({ ...snapshot, blockers: [] }, tree.pbis, criteria, reference).items,
  ).toEqual([]);
});
