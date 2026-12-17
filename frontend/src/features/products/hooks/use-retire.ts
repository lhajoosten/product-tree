import { useAppMutation } from "@/core/query/query";
import { retire } from "@/api/retirement";
import type { Retire } from "@/api/generated/types.gen";
import { useTreeWrite } from "./use-tree-write";
import type { MoveScope } from "../lib/moving";
import { retirementPath } from "../lib/retirement";
export function useRetire(scope: MoveScope) {
  const { key, path } = retirementPath(scope);
  return useAppMutation({
    ...useTreeWrite(scope.accountId, scope.workspaceId, scope.productId),
    invalidate: [{ queryKey: [...key, "recovery"] }],
    mutationFn: (change: Retire) => retire(path, change),
    meta: { toast: { success: (item) => "Archived " + item.root.name + "." } },
  });
}
