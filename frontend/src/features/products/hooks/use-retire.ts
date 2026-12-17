import { useUndo } from "./use-undo";
import { useNavigate } from "@tanstack/react-router";
import { productsQuery } from "../lib/product-query";
import { useAppMutation } from "@/core/query/query";
import { retire } from "@/api/retirement";
import type { Retire } from "@/api/generated/types.gen";
import { useTreeWrite } from "./use-tree-write";
import type { MoveScope } from "../lib/moving";
import { retirementPath } from "../lib/retirement";
import { specification } from "../lib/specification-query";
import { execution } from "../lib/execution";
export function useRetire(scope: MoveScope, whole: boolean, parent?: string | null) {
  const { key, path } = retirementPath(scope);
  const navigate = useNavigate();
  const write = useTreeWrite(scope.accountId, scope.workspaceId, scope.productId);
  const offer = useUndo(scope);
  return useAppMutation({
    ...(whole
      ? {
          mutationKey: write.mutationKey,
        }
      : write),
    invalidate: whole
      ? [
          {
            queryKey: productsQuery(scope.accountId, scope.workspaceId).options.queryKey,
            exact: true,
          },
        ]
      : [
          { queryKey: [...key, "recovery"] },
          ...(parent
            ? [specification, execution].map((query) => ({
                queryKey: query(scope.accountId, { ...path, pbi_id: parent }).queryKey,
                exact: true,
              }))
            : []),
        ],
    mutationFn: (change: Retire) => retire(path, change),
    onSuccess: async (item) => {
      if (whole)
        await navigate({
          to: "/workspaces/$workspaceId",
          params: { workspaceId: scope.workspaceId },
        });
      const message =
        item.state === "archived"
          ? "Archived " + item.root.name + "."
          : "Moved " + item.root.name + " to Trash.";
      offer(item.undo, message + (item.note ? " " + item.note : ""));
    },
  });
}
