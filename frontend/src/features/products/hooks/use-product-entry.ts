import { useEffect } from "react";
import { useRouterState, useSearch } from "@tanstack/react-router";
import type { TreeSnapshot } from "@/api/generated/types.gen";
import { rememberEntry } from "@/features/products/lib/product-entry";

export function useProductEntry(
  account: string,
  product: string,
  tree: TreeSnapshot,
  validPath: boolean,
  editable: boolean,
) {
  const { view, sprint, planning, board } = useSearch({
    from: "/workspaces/$workspaceId_/products/$productId",
  });
  const hash = useRouterState({ select: (state) => state.location.hash });
  const pending = useRouterState({ select: (state) => state.isLoading });
  useEffect(() => {
    if (pending || !validPath || view === "settings") return;
    const plans = tree.sprints ?? [];
    const selected = plans.find((plan) => plan.id === sprint);
    if (view === "sprint" && !selected && (sprint || plans.length)) return;
    rememberEntry(account, product, {
      hash,
      search: {
        view,
        sprint: selected?.id,
        board,
        planning: editable ? planning : undefined,
      },
    });
  }, [account, product, hash, view, sprint, planning, board, tree, validPath, editable, pending]);
}
