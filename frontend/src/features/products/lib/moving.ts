import { createContext } from "react";
import type { TreeSnapshot, Item, Draft, TaskParent } from "@/api/generated/types.gen";

export type Movable = Item & { kind: "feature" | "pbi" | "task" };
export type MoveScope = { accountId: string; workspaceId: string; productId: string };
export const Moving = createContext<((item: Movable, destination?: string) => void) | undefined>(
  undefined,
);

export function plan(tree: TreeSnapshot, item: Draft) {
  const sprint = tree.sprints?.find((s) => s.pbi_ids.includes(item.id));
  const release = tree.releases.find((r) => r.id === item.release_id);
  return {
    label: (release?.name ?? "No release") + " · " + (sprint?.name ?? "No sprint"),
    sprint_id: sprint?.id ?? null,
  };
}
export function parent(tree: TreeSnapshot, item: Draft, revision: number): TaskParent {
  return {
    id: item.id,
    revision,
    release_id: item.release_id,
    sprint_id: plan(tree, item).sprint_id,
  };
}
export function taskBlocked(tree: TreeSnapshot, id: string) {
  const task = tree.tasks?.find((t) => t.id === id);
  if (!task || (task.stage ?? "todo") !== "todo")
    return "Started or reviewed tasks must stay with their PBI.";
  const remaining = tree.tasks?.filter((t) => t.pbi_id === task.pbi_id && t.id !== id);
  if (
    remaining?.length &&
    remaining.every((t) => t.stage === "completed" || t.stage === "in_review")
  )
    return "Moving the last pending task would change the review status of its PBI.";
  return undefined;
}
export function eligible(pbi: Draft) {
  return ["draft", "ready", "in_progress"].includes(pbi.stage ?? "draft");
}

export function destinations(tree: TreeSnapshot, item: Movable) {
  const epic = new Map(tree.epics.map((e) => [e.id, e.name]));
  if (item.kind === "feature") {
    const source = tree.features.find((f) => f.id === item.id)?.epic_id;
    return { label: "New epic", source, items: tree.epics };
  }
  const features = tree.features.map((f) => ({ ...f, name: epic.get(f.epic_id) + " / " + f.name }));
  if (item.kind === "pbi")
    return {
      label: "New feature",
      source: tree.pbis.find((p) => p.id === item.id)?.feature_id,
      items: features,
    };
  const feature = new Map(features.map((f) => [f.id, f.name]));
  const source = tree.tasks?.find((t) => t.id === item.id)?.pbi_id;
  return {
    label: "New PBI",
    source,
    items: tree.pbis.map((p) => ({
      id: p.id,
      name: feature.get(p.feature_id) + " / " + p.name,
      disabled: !eligible(p),
    })),
  };
}
