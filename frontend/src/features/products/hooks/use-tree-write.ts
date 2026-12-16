import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";
import { useRouteRefresh } from "@/core/query/routeRefresh";
import { treeQuery } from "@/features/products/lib/tree-query";

export function useTreeWrite(accountId: string, workspaceId: string, productId: string) {
  const key = treeQuery(accountId, workspaceId, productId).options.queryKey;
  return {
    mutationKey: key,
    refreshKey: key,
    refresh: useRouteRefresh(),
    refreshOnError: shouldRefreshAfterFailure,
  };
}
