import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { Item, TreeSnapshot } from "@/api/generated/types.gen";
import { hierarchy, trail, selectionKey } from "@/features/products/lib/hierarchy";

export function useTreeSelection(product: Item, tree: TreeSnapshot) {
  const bookmark = useRouterState({ select: (state) => state.location.hash });
  const navigate = useNavigate();
  const hash = selectionKey(tree, bookmark);
  useEffect(() => {
    if (bookmark !== hash) void navigate({ search: true, hash, replace: true, resetScroll: false });
  }, [bookmark, hash, navigate]);
  const byProduct = hash.split("/")[0] === "product";
  const root = useMemo(() => hierarchy(product, tree, byProduct), [product, tree, byProduct]);
  const path = useMemo(() => trail(root, hash), [root, hash]);
  const current = path.at(-1) ?? root;
  const [expanded, setExpanded] = useState(() => ({
    hash,
    keys: new Set([root.key, ...path.map((item) => item.key)]),
  }));
  const opened = expanded.keys;
  function setOpened(keys: Set<string>) {
    setExpanded({ hash, keys });
  }
  if (expanded.hash !== hash)
    setOpened(new Set([...opened, root.key, ...path.map((item) => item.key)]));
  function toggle(key: string) {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    setOpened(next);
  }
  function select(key: string) {
    if (key === hash) setOpened(new Set([...opened, ...path.map((item) => item.key)]));
    else void navigate({ search: true, hash: key, resetScroll: false });
  }
  return {
    root,
    path,
    current,
    opened,
    toggle,
    select,
    collapse: () => setOpened(new Set([root.key])),
  };
}
