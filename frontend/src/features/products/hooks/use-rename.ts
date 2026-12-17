import { useAppMutation } from "@/core/query/query";
import { renameItem } from "@/api/tree";
import { execution } from "../lib/execution";
import { specification } from "../lib/specification-query";
import { productQuery, productsQuery } from "../lib/product-query";
import type { Target } from "../lib/renaming";
import { useTreeWrite } from "./use-tree-write";

function related(account: string, workspace_id: string, product_id: string, target: Target) {
  if (target.kind === "task") {
    const path = { workspace_id, product_id, pbi_id: target.pbi_id };
    return [execution(account, path), specification(account, path)];
  }
  if (target.kind === "product")
    return [
      productQuery(account, workspace_id, product_id).options,
      productsQuery(account, workspace_id).options,
    ];
  return [];
}
export function useRename(account: string, workspace: string, product: string, target: Target) {
  return useAppMutation({
    ...useTreeWrite(account, workspace, product),
    invalidate: related(account, workspace, product, target).map(({ queryKey }) => ({
      queryKey,
      exact: true,
    })),
    mutationFn: (name: string) => renameItem(workspace, product, { ...target, name }),
    meta: { toast: { success: "Name updated." } },
  });
}
