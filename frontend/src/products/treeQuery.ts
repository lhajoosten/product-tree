import { useRouter } from "@tanstack/react-router";
import type { Draft } from "../api/generated/types.gen";
import { productKey, routeQuery, useRouteMutation } from "../api/query";
import { readTree, swapPriority } from "../api/tree";

export function treeQuery(accountId: string, workspaceId: string, productId: string) {
  return routeQuery([...productKey(accountId, workspaceId, productId), "tree"], (signal) =>
    readTree(workspaceId, productId, signal),
  );
}

type Move = { item: Draft; neighbor: Draft };

export function useMovePriority(accountId: string, workspaceId: string, productId: string) {
  const router = useRouter();
  return useRouteMutation(treeQuery(accountId, workspaceId, productId), {
    meta: { toast: { success: "Backlog priority updated." } },
    write: ({ item, neighbor }: Move) => swapPriority(workspaceId, productId, item, neighbor),
    optimistic: (tree, { item, neighbor }) => ({
      ...tree,
      pbis: tree.pbis.map((pbi) => {
        if (pbi.id === item.id) return { ...pbi, priority: neighbor.priority };
        if (pbi.id === neighbor.id) return { ...pbi, priority: item.priority };
        return pbi;
      }),
    }),
    refresh: async () => {
      await router.invalidate({ sync: true });
      // Router can render its error boundary while invalidate resolves.
      const failed = router.state.matches.find((match) => match.status === "error");
      if (failed) throw failed.error;
    },
  });
}
