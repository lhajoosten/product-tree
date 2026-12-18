import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { Item, TreeSnapshot } from "@/api/generated/types.gen";
import {
  type ExplorerGrouping,
  hierarchy,
  trail,
  selectionKey,
} from "@/features/products/lib/hierarchy";

export function useTreeSelection(product: Item, tree: TreeSnapshot, independentView: boolean) {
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
  // Browsing another grouping must not change the active filter.
  const selectedGroup = byProduct ? "product" : "release";
  const [grouping, setGrouping] = useState<ExplorerGrouping>(selectedGroup);
  const root = useMemo(
    () =>
      grouping === selectedGroup ? selectedRoot : hierarchy(product, tree, grouping === "product"),
    [grouping, selectedGroup, selectedRoot, product, tree],
  );
  // A move changes the ancestor path without changing the item's bookmark.
  const trailKey = [hash, ...path.map((item) => item.key)].join("|");
  const [expanded, setExpanded] = useState(() => ({
    trailKey,
    keys: new Set([root.key, ...path.map((item) => item.key)]),
  }));
  const opened = expanded.keys;
  function setOpened(keys: Set<string>) {
    setExpanded({ trailKey, keys });
  }
  if (expanded.trailKey !== trailKey) {
    setGrouping(selectedGroup);
    setOpened(new Set([...opened, selectedRoot.key, ...path.map((item) => item.key)]));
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
    activeKey: independentView ? null : (path.at(-1)?.key ?? null),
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
