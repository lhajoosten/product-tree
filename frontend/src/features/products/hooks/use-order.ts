import { useAppMutation } from "@/core/query/query";
import { orderItems, type Reorder } from "@/api/tree";
import { useTreeWrite } from "./use-tree-write";
import { specification } from "../lib/specification-query";
import type { MoveScope } from "../lib/moving";

export function useOrder({ accountId, workspaceId, productId }: MoveScope, taskParent?: string) {
  const path = { workspace_id: workspaceId, product_id: productId, pbi_id: taskParent ?? "" };
  return useAppMutation({
    ...useTreeWrite(accountId, workspaceId, productId),
    invalidate: taskParent
      ? [{ queryKey: specification(accountId, path).queryKey, exact: true }]
      : [],
    mutationFn: (change: Reorder) => orderItems(workspaceId, productId, change),
    meta: { toast: { success: "Order updated." } },
  });
}
