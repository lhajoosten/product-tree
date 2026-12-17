import { createContext } from "react";
import type { RenameItem, RenameTask, TreeSnapshot, Item } from "@/api/generated/types.gen";
import type { Level } from "./hierarchy";

export type Target = Omit<RenameItem, "name"> | Omit<RenameTask, "name">;
export type Named = Item & { kind: Level | "sprint" };
export const Renaming = createContext<(item: Named) => (() => void) | undefined>(() => undefined);

export function editableNames(tree: TreeSnapshot, open: (target: Target) => void) {
  const editable = new Set(
    tree.pbis
      .filter((p) => ["draft", "ready", "in_progress"].includes(p.stage ?? "draft"))
      .map((p) => p.id),
  );
  const tasks = new Map(
    tree.tasks
      ?.filter((t) => editable.has(t.pbi_id) && ["todo", "in_progress"].includes(t.stage ?? "todo"))
      .map((t) => [t.id, t.pbi_id]),
  );
  return ({ id, name: expected_name, kind }: Named) => {
    if (kind === "unscheduled") return undefined;
    if (kind === "pbi" && !editable.has(id)) return undefined;
    if (kind === "task") {
      const pbi_id = tasks.get(id);
      return pbi_id ? () => open({ id, expected_name, kind, pbi_id }) : undefined;
    }
    return () => open({ id, expected_name, kind });
  };
}
