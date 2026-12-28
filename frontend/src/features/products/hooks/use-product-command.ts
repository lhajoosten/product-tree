import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import type { ProductCommand } from "../lib/product-commands";
import { itemScope } from "../lib/hierarchy";

export function useProductCommand() {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { view } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const hash = useRouterState({ select: (state) => state.location.hash });

  function open(command: ProductCommand) {
    if ("item" in command) {
      const { id, release_id } = command.item;
      const scope = itemScope(!hash || hash.split("/")[0] === "product", release_id);
      void navigate({
        search: ({ sprint, planning, board }) => ({ sprint, planning, board }),
        hash: scope + "/pbi/" + id,
        resetScroll: false,
      });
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
      hash: value === undefined ? "product" : true,
      resetScroll: false,
    });
  }
  return { view, open };
}
