import type { Draft } from "../../../api/generated/types.gen";
import { useAppMutation } from "../../../core/query/query";
import { estimatePbi } from "../../../api/tree";
import { useTreeWrite } from "./use-tree-write";

export function useEstimate(accountId: string, workspace: string, product: string, item: Draft) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspace, product),
    mutationFn: (minutes: number | null) => estimatePbi(workspace, product, item, minutes),
    meta: { toast: { success: "Estimate saved." } },
  });
}
