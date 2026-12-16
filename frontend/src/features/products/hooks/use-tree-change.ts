import { useAppMutation, writeQuery } from "../../../core/query/query";
import { changeTree, type TreeChange } from "../../../api/tree";
import { useTreeWrite } from "./use-tree-write";

export function useTreeChange(accountId: string, workspaceId: string, productId: string) {
  const tree = useTreeWrite(accountId, workspaceId, productId);
  return useAppMutation({
    ...tree,
    meta: { toast: { success: "Product tree updated." } },
    mutationFn: (change: TreeChange) => changeTree(workspaceId, productId, change),
    optimistic: (change) => {
      if (change.kind === "background")
        return [writeQuery(tree.refreshKey, (old) => ({ ...old, background: change.background }))];
      if (change.kind === "icon")
        return [writeQuery(tree.refreshKey, (old) => ({ ...old, icon: change.icon }))];
      return [];
    },
  });
}
