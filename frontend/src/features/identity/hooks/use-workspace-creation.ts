import { accountKey, useAppMutation } from "../../../core/query/query";
import { createWorkspace } from "../../../api/identity";

export function useWorkspaceCreation(account: string) {
  return useAppMutation({
    mutationKey: [...accountKey(account), "new-workspace"],
    mutationFn: (name: string) => createWorkspace(name),
    meta: { toast: { success: "Workspace created." } },
  });
}
