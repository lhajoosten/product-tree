import { useAppMutation } from "@/core/query/query";
import { duplicateItem, type Duplicate } from "@/api/tree";
import { useTreeWrite } from "./use-tree-write";
import { specification } from "../lib/specification-query";
import { execution } from "../lib/execution";
import type { MoveScope } from "../lib/moving";

export function useDuplicate({ accountId, workspaceId, productId }: MoveScope, parents: string[]) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspaceId, productId),
    invalidate: parents.flatMap((pbi_id) => {
      const path = { workspace_id: workspaceId, product_id: productId, pbi_id };
      return [specification(accountId, path), execution(accountId, path)].map(({ queryKey }) => ({
        queryKey,
        exact: true,
      }));
    }),
    mutationFn: (change: Duplicate) => duplicateItem(workspaceId, productId, change),
    meta: { toast: { success: (item) => "Created " + item.name + "." } },
  });
}
