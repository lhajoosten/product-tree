import { useUndo } from "./use-undo";
import type { Draft } from "@/api/generated/types.gen";
import { useAppMutation, writeQuery } from "@/core/query/query";
import { swapPriority } from "@/api/tree";
import { useTreeWrite } from "./use-tree-write";

type Move = { item: Draft; neighbor: Draft };

export function useBacklogPriority(accountId: string, workspaceId: string, productId: string) {
  const tree = useTreeWrite(accountId, workspaceId, productId);
  const offer = useUndo({ accountId, workspaceId, productId });
  return useAppMutation({
    ...tree,
    onSuccess: (token) => offer(token, "Backlog priority updated."),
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
