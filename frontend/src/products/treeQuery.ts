import { useRouter } from "@tanstack/react-router";
import type { Draft } from "../api/generated/types.gen";
import { routeQuery, useRouteMutation } from "../api/query";
import { readTree, swapPriority } from "../api/tree";

export function treeQuery(accountId: string, workspaceId: string, productId: string) {
  return routeQuery(["tree", accountId, workspaceId, productId], (signal) =>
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
    refresh: () => router.invalidate({ sync: true }),
  });
}
