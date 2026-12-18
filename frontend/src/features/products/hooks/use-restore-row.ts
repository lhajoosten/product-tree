import { useEffect, useRef, useState } from "react";
import { useRouterState, useSearch } from "@tanstack/react-router";
import { useListOrigin } from "./use-list-origin";
export function findRow(list: HTMLElement, id: string) {
  return Array.from(list.querySelectorAll<HTMLButtonElement>("[data-row-id]")).find(
    (row) => row.dataset.rowId === id,
  );
}

export function useRestoreRow() {
  const list = useRef<HTMLDivElement>(null);
  const { origin: source, clear } = useListOrigin();
  // Only restore on a fresh list mount, never while opening its inspector.
  const [origin] = useState(source);
  const { view } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const hash = useRouterState({ select: (state) => state.location.hash });
  useEffect(() => {
    if (!origin || view !== origin.search.view || hash !== origin.hash || !list.current) return;
    const content = list.current.closest<HTMLElement>("[data-product-content]");
    const button = findRow(list.current, origin.item);
    if (content) content.scrollTop = origin.top;
    button?.focus({ preventScroll: true });
    clear(undefined);
  }, [origin, clear, hash, view]);
  return list;
}
