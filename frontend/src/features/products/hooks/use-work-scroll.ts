import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { useSearch } from "@tanstack/react-router";

type Offset = { id?: string; top: number };

export function useWorkScroll(scope: string, selected: string | undefined) {
  const { view, sprint, board, planning } = useSearch({
    from: "/workspaces/$workspaceId_/products/$productId",
  });
  const offsets = useRef(new Map<string, Offset>());
  const selectedId = useEffectEvent(() => selected);
  const mode = planning ? "plan" : board === false ? "list" : "board";
  const pane =
    view === "sprint" ? [scope, sprint, mode].join("/") : view === "backlog" ? scope : null;

  // Restore a previously visited pane exactly. Only reveal on a view change,
  // never while typing a filter, moving a card or dismissing an inspector.
  useLayoutEffect(() => {
    if (pane === null) return undefined;
    const element = document.querySelector<HTMLElement>("[data-product-content]");
    if (!element) return undefined;
    const saved = offsets.current.get(pane);
    const id = selectedId();
    if (saved) element.scrollTop = saved.top;
    if (id && saved?.id !== id) {
      element
        .querySelector('[data-work-id="' + CSS.escape(id) + '"]')
        ?.scrollIntoView({ block: "nearest" });
    }
    const positions = offsets.current;
    const remember = () => positions.set(pane, { id: selectedId(), top: element.scrollTop });
    element.addEventListener("scroll", remember);
    return () => element.removeEventListener("scroll", remember);
  }, [pane]);
}
