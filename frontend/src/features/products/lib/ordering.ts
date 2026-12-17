import { createContext } from "react";
import type { Item, TreeSnapshot } from "@/api/generated/types.gen";
import type { Reorder } from "@/api/tree";
import type { Level } from "./hierarchy";
import type { TreeViewDrag } from "@/core/ui/TreeView";

export type OrderTarget = Item & { kind: Level; itemKey?: string };
export type OrderingActions = {
  open: (item: OrderTarget, visible?: readonly string[]) => void;
  drag: (item: OrderTarget, visible?: readonly string[]) => TreeViewDrag | undefined;
};
export const Ordering = createContext<OrderingActions | undefined>(undefined);

export function orderable(item: OrderTarget) {
  return ["epic", "feature", "pbi", "task"].includes(item.kind);
}
function siblings(tree: TreeSnapshot, product: string, item: OrderTarget) {
  switch (item.kind) {
    case "epic":
      return { kind: item.kind, parent_id: product, rows: tree.epics } as const;
    case "feature": {
      const id = tree.features.find((f) => f.id === item.id)?.epic_id;
      if (id)
        return {
          kind: item.kind,
          parent_id: id,
          rows: tree.features.filter((f) => f.epic_id === id),
        } as const;
      break;
    }
    case "task": {
      const id = tree.tasks?.find((t) => t.id === item.id)?.pbi_id;
      if (id)
        return {
          kind: item.kind,
          parent_id: id,
          rows: tree.tasks?.filter((t) => t.pbi_id === id) ?? [],
        } as const;
      break;
    }
  }
  return undefined;
}

function releaseSubset(tree: TreeSnapshot, item: OrderTarget) {
  const scope = item.itemKey?.split("/")[0];
  if (!scope || scope === "product") return undefined;
  if (item.kind === "pbi")
    return tree.pbis.filter((p) => (p.release_id ?? "unscheduled") === scope).map((p) => p.id);
  if (scope === "unscheduled" || item.kind === "task") return undefined;
  const rows = item.kind === "epic" ? tree.epics : tree.features;
  return rows.filter((r) => r.release_ids.includes(scope)).map((r) => r.id);
}

export function sequence(
  tree: TreeSnapshot,
  product: string,
  item: OrderTarget,
  subset?: readonly string[],
) {
  const group = siblings(tree, product, item);
  const priorities = [...tree.pbis].sort((a, b) => b.priority - a.priority);
  const rows = group?.rows ?? priorities;
  const visibleIds = subset ?? releaseSubset(tree, item);
  const selected = visibleIds && new Set(visibleIds);
  const slots = rows
    .map(({ id, name }, index) => ({ id, name, rank: index + 1 }))
    .filter((row) => !selected || selected.has(row.id));
  const visible = slots.map((row) => row.id);
  function change(target_id: string): Reorder {
    const position = { id: item.id, target_id, visible };
    if (group)
      return {
        ...position,
        kind: group.kind,
        parent_id: group.parent_id,
        expected: group.rows.map((row) => row.id),
      };
    return {
      ...position,
      kind: "pbi",
      expected: priorities.map(({ id, release_id, priority }) => ({ id, release_id, priority })),
    };
  }
  return {
    slots,
    total: rows.length,
    change,
    taskParent: group?.kind === "task" ? group.parent_id : undefined,
  };
}
