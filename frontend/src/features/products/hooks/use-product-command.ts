import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useListOrigin } from "./use-list-origin";
import type { ProductCommand } from "../lib/product-commands";
import { itemScope } from "../lib/hierarchy";

export function useProductCommand() {
  const { origin, remember } = useListOrigin();
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { view } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const hash = useRouterState({ select: (state) => state.location.hash });

  function openWork(key: string) {
    if (view === "backlog" || view === "sprint") {
      const pane = document.querySelector<HTMLElement>("[data-product-content]");
      remember(key.split("/")[2], pane?.scrollTop ?? 0);
    }
    void navigate({
      search: ({ sprint, planning, board }) => ({ sprint, planning, board }),
      hash: key,
      resetScroll: false,
    });
  }

  function destinationScope(value: string | undefined) {
    if (value === undefined) return "product";
    if (value !== "sprint" && value !== "backlog") return true;
    // The full page names one PBI. Its source list may span an entire feature or release.
    const [, kind, id] = hash.split("/");
    if (kind === "pbi" && origin && origin.item === id) return origin.hash;
    return true;
  }

  function open(command: ProductCommand) {
    if ("item" in command) {
      const { id, release_id } = command.item;
      const scope = itemScope(!hash || hash.split("/")[0] === "product", release_id);
      openWork(scope + "/pbi/" + id);
      return;
    }
    const value = command.view;
    if (view === value && (value !== undefined || !hash || hash === "product")) return;
    if (value === "inbox" || value === "settings") {
      void navigate({ search: { view: value }, hash: "product" });
      return;
    }
    void navigate({
      search: ({ sprint, planning, board }) => ({ view: value, sprint, planning, board }),
      hash: destinationScope(value),
      resetScroll: false,
    });
  }
  return { view, open, openWork };
}
