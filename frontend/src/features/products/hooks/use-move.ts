import { useUndo } from "./use-undo";
import { useAppMutation } from "@/core/query/query";
import { moveItem, type Move } from "@/api/tree";
import { useTreeWrite } from "./use-tree-write";
import { specification } from "../lib/specification-query";
import { execution } from "../lib/execution";
import type { MoveScope } from "../lib/moving";

export function useMove({ accountId, workspaceId, productId }: MoveScope, parents: string[]) {
  const offer = useUndo({ accountId, workspaceId, productId });
  return useAppMutation({
    ...useTreeWrite(accountId, workspaceId, productId),
    invalidate: parents.flatMap((pbi_id) => {
      const path = { workspace_id: workspaceId, product_id: productId, pbi_id };
      return [specification(accountId, path), execution(accountId, path)].map(({ queryKey }) => ({
        queryKey,
        exact: true,
      }));
    }),
    mutationFn: (change: Move) => moveItem(workspaceId, productId, change),
    onSuccess: (token) => offer(token, "Item moved."),
  });
}
