import { createContext } from "react";
import type { Item, TreeSnapshot } from "@/api/generated/types.gen";
import type { Duplicate } from "@/api/tree";
import type { Named } from "./renaming";
import { destinations, eligible } from "./moving";

export type Source = Item & { kind: Duplicate["kind"] };
export type CopyPreview = { item: Source; tree: TreeSnapshot };
export const Duplicating = createContext<(item: Named) => (() => void) | undefined>(
  () => undefined,
);
export function copies(tree: TreeSnapshot, open: (preview: CopyPreview) => void) {
  return ({ kind, id, name }: Named) => {
    if (kind === "unscheduled" || kind === "product") return undefined;
    if (kind === "task") {
      const parent = tree.tasks?.find((t) => t.id === id)?.pbi_id;
      if (!tree.pbis.some((p) => p.id === parent && eligible(p))) return undefined;
    }
    return () => open({ tree, item: { id, kind, name } });
  };
}

export function destination({ item, tree }: CopyPreview) {
  const { kind } = item;
  if (kind === "pbi" || kind === "feature") {
    const choice = destinations(tree, { ...item, kind });
    return {
      label: kind === "pbi" ? "Feature" : "Epic",
      initial: choice.source ?? "",
      options: choice.items.map((i) => ({ value: i.id, label: i.name })),
    };
  }
  return undefined;
}

export function copyRequest(
  item: Source,
  name: string,
  parent: string,
  revision: number,
): Duplicate {
  const base = { name, id: item.id, expected_name: item.name };
  switch (item.kind) {
    case "task":
      return { ...base, kind: item.kind, pbi_id: parent, revision };
    case "feature":
      return { ...base, kind: item.kind, epic_id: parent };
    case "pbi":
      return { ...base, kind: item.kind, feature_id: parent, revision };
    default:
      return { ...base, kind: item.kind };
  }
}
