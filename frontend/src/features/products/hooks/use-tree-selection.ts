import { useProductSelection } from "./use-product-selection";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { Item, TreeSnapshot } from "@/api/generated/types.gen";
import {
  type ExplorerGrouping,
  hierarchy,
  itemScope,
  trail,
  selectionKey,
} from "@/features/products/lib/hierarchy";

export function useTreeSelection(
  product: Item,
  tree: TreeSnapshot,
  independentView: boolean,
  inList: boolean,
) {
  const bookmark = useRouterState({ select: (state) => state.location.hash });
  // The new hash can arrive before the previous route's search state unmounts.
  const navigating = useRouterState({ select: (state) => state.isLoading });
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const canonical = independentView ? "product" : selectionKey(tree, bookmark);
  const hash = canonical === "releases" ? "" : canonical || "product";
  useEffect(() => {
    if (!navigating && bookmark !== canonical)
      void navigate({ search: true, hash: canonical, replace: true, resetScroll: false });
  }, [bookmark, canonical, navigate, navigating]);
  const byProduct = hash.split("/")[0] === "product";
  const selectedRoot = useMemo(
    () => hierarchy(product, tree, byProduct),
    [product, tree, byProduct],
  );
  const path = useMemo(() => trail(selectedRoot, hash), [selectedRoot, hash]);
  const current = path.at(-1) ?? selectedRoot;
  const work = useProductSelection(tree.pbis, path.find((item) => item.kind === "pbi")?.id, inList);
  // Browsing another grouping must not change the active filter.
  const selectedGroup = byProduct ? "product" : "release";
  const [grouping, setGrouping] = useState<ExplorerGrouping>(selectedGroup);
  const root = useMemo(
    () =>
      grouping === selectedGroup ? selectedRoot : hierarchy(product, tree, grouping === "product"),
    [grouping, selectedGroup, selectedRoot, product, tree],
  );
  const highlight = inList ? work.id : undefined;
  const selectedPath = useMemo(() => {
    if (!highlight) return [];
    const item = tree.pbis.find((candidate) => candidate.id === highlight);
    const prefix = itemScope(grouping === "product", item?.release_id);
    return trail(root, prefix + "/pbi/" + highlight);
  }, [root, grouping, tree.pbis, highlight]);
  // Highlight the work without narrowing the list or replacing its breadcrumbs.
  const ancestors = [...path, ...selectedPath.slice(0, -1)].map((item) => item.key);
  // A move changes the ancestor path without changing the item's bookmark.
  const trailKey = [hash, ...ancestors, highlight].join("|");
  const [expanded, setExpanded] = useState(() => ({
    trailKey,
    hash,
    keys: new Set([root.key, ...ancestors]),
  }));
  const opened = expanded.keys;
  function setOpened(keys: Set<string>) {
    setExpanded({ trailKey, hash, keys });
  }
  if (expanded.trailKey !== trailKey) {
    if (expanded.hash !== hash) setGrouping(selectedGroup);
    setOpened(new Set([...opened, selectedRoot.key, ...ancestors]));
  }
  function group(next: ExplorerGrouping) {
    const key = next === "product" ? "product" : "";
    setGrouping(next);
    setOpened(new Set([...opened, key]));
  }
  function toggle(key: string) {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    setOpened(next);
  }
  function select(key: string) {
    if (independentView) void navigate({ search: {}, hash: key || "releases", resetScroll: false });
    else if (key === hash) setOpened(new Set([...opened, ...path.map((item) => item.key)]));
    else void navigate({ search: true, hash: key || "releases", resetScroll: false });
  }
  return {
    root,
    work,
    activeKey: independentView ? null : (selectedPath.at(-1)?.key ?? path.at(-1)?.key ?? null),
    path,
    current,
    grouping,
    opened,
    group,
    toggle,
    select,
    collapse: () => setOpened(new Set([root.key])),
  };
}
