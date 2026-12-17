import { useAppMutation } from "@/core/query/query";
import { retire } from "@/api/retirement";
import type { Retire } from "@/api/generated/types.gen";
import { useTreeWrite } from "./use-tree-write";
import type { MoveScope } from "../lib/moving";
import { retirementPath } from "../lib/retirement";
import { specification } from "../lib/specification-query";
import { execution } from "../lib/execution";
export function useRetire(scope: MoveScope, parent?: string | null) {
  const { key, path } = retirementPath(scope);
  return useAppMutation({
    ...useTreeWrite(scope.accountId, scope.workspaceId, scope.productId),
    invalidate: [
      { queryKey: [...key, "recovery"] },
      ...(parent
        ? [specification, execution].map((query) => ({
            queryKey: query(scope.accountId, { ...path, pbi_id: parent }).queryKey,
            exact: true,
          }))
        : []),
    ],
    mutationFn: (change: Retire) => retire(path, change),
    meta: {
      toast: {
        success: (item) =>
          item.state === "archived"
            ? "Archived " + item.root.name + "."
            : "Moved " + item.root.name + " to Trash.",
      },
    },
  });
}
