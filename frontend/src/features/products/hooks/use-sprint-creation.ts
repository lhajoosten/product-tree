import { useAppMutation } from "../../../core/query/query";
import { createSprint } from "../../../api/tree";
import { useTreeWrite } from "./use-tree-write";

export function useSprintCreation(accountId: string, workspace: string, product: string) {
  return useAppMutation({
    ...useTreeWrite(accountId, workspace, product),
    mutationFn: (name: string) => createSprint(workspace, product, name),
    meta: { toast: { success: "Sprint created." } },
  });
}
