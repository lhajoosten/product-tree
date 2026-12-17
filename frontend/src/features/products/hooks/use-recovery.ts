import { defineQuery, useAppQuery, productKey, useAppMutation } from "@/core/query/query";
import { useRouteRefresh } from "@/core/query/routeRefresh";
import { workspaceKey } from "@/features/identity/lib/workspace-query";
import { recovery, workspaceRecovery, restore } from "@/api/retirement";
import type { RecoveryEntry } from "@/api/generated/types.gen";
import { productsQuery } from "../lib/product-query";

export type RecoveryScope = { accountId: string; workspaceId: string; productId?: string };
export function useRecovery({ accountId, workspaceId, productId }: RecoveryScope) {
  const key = productId
    ? productKey(accountId, workspaceId, productId)
    : workspaceKey(accountId, workspaceId);
  const queryKey = [...key, "recovery"];
  const query = useAppQuery({
    ...defineQuery(queryKey, (signal) =>
      productId
        ? recovery({ workspace_id: workspaceId, product_id: productId }, signal)
        : workspaceRecovery(workspaceId, signal),
    ),
    gcTime: 0,
  });
  const change = useAppMutation({
    mutationKey: queryKey,
    onSuccess: async (_result, row, _context, { client }) => {
      if (productId) return;
      const restoredProduct = productKey(accountId, workspaceId, row.product_id);
      await client.cancelQueries({ queryKey: restoredProduct });
      await client.invalidateQueries({ queryKey: restoredProduct });
    },
    mutationFn: (row: RecoveryEntry) => restore(workspaceId, row.id, productId),
    invalidate: [
      { queryKey, exact: true },
      { queryKey: productId ? key : productsQuery(accountId, workspaceId).options.queryKey },
    ],
    refresh: useRouteRefresh(),
    meta: { toast: { success: (_, row) => "Restored " + row.root.name + "." } },
  });
  return { query, change };
}
