import { useRouter } from "@tanstack/react-router";
import type { Draft } from "../api/generated/types.gen";
import { productKey, routeQuery, useAppMutation, writeQuery } from "../api/query";
import { changeTree, readTree, swapPriority, type TreeChange } from "../api/tree";

export function treeQuery(accountId: string, workspaceId: string, productId: string) {
  return routeQuery([...productKey(accountId, workspaceId, productId), "tree"], (signal) =>
    readTree(workspaceId, productId, signal),
  );
}

export function useTreeWrite(accountId: string, workspaceId: string, productId: string) {
  const router = useRouter();
  const key = treeQuery(accountId, workspaceId, productId).options.queryKey;
  return {
    mutationKey: key,
    refreshKey: key,
    refresh: async () => {
      await router.invalidate({ sync: true });
      // Router can render its error boundary while invalidate resolves.
      const failed = router.state.matches.find((match) => match.status === "error");
      if (failed) throw failed.error;
    },
  };
}

export function useChangeTree(accountId: string, workspaceId: string, productId: string) {
  const tree = useTreeWrite(accountId, workspaceId, productId);
  return useAppMutation({
    ...tree,
    meta: { toast: { success: "Product tree updated." } },
    mutationFn: (change: TreeChange) => changeTree(workspaceId, productId, change),
    optimistic: (change) => {
      if (change.kind === "background")
        return [writeQuery(tree.refreshKey, (old) => ({ ...old, background: change.background }))];
      if (change.kind === "icon")
        return [writeQuery(tree.refreshKey, (old) => ({ ...old, icon: change.icon }))];
      return [];
    },
  });
}

type Move = { item: Draft; neighbor: Draft };

export function useMovePriority(accountId: string, workspaceId: string, productId: string) {
  const tree = useTreeWrite(accountId, workspaceId, productId);
  return useAppMutation({
    ...tree,
    meta: { toast: { success: "Backlog priority updated." } },
    mutationFn: ({ item, neighbor }: Move) => swapPriority(workspaceId, productId, item, neighbor),
    optimistic: ({ item, neighbor }) => [
      writeQuery(tree.refreshKey, (current) => ({
        ...current,
        pbis: current.pbis.map((pbi) => {
          if (pbi.id === item.id) return { ...pbi, priority: neighbor.priority };
          if (pbi.id === neighbor.id) return { ...pbi, priority: item.priority };
          return pbi;
        }),
      })),
    ],
  });
}
