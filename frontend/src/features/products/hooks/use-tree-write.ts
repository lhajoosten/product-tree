import { invalidateSnapshot } from "@/core/query/query";
import { useQueryClient } from "@tanstack/react-query";
import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";
import { useRouteRefresh } from "@/core/query/routeRefresh";
import { treeQuery } from "@/features/products/lib/tree-query";

export function useTreeWrite(accountId: string, workspaceId: string, productId: string) {
  const client = useQueryClient();
  const key = treeQuery(accountId, workspaceId, productId).options.queryKey;
  return {
    mutationKey: key,
    refreshKey: key,
    // Force the post-write read even if the user left this product during the write.
    onSettled: () => invalidateSnapshot(client, key),
    refresh: useRouteRefresh(),
    refreshOnError: shouldRefreshAfterFailure,
  };
}
