import { useAppMutation } from "../../../core/query/query";
import type { PolicyUpdate, PolicyVersion } from "../../../api/generated/types.gen";
import { previewPolicy, savePolicy, type PolicyPath } from "../../../api/policy";
import { useTreeWrite } from "./use-tree-write";
import { policyKey } from "../lib/policy-key";

export function usePolicyActions(account: string, path: PolicyPath) {
  const key = policyKey(account, path);
  const preview = useAppMutation({
    mutationKey: [...key, "preview"],
    mutationFn: (proposal: PolicyVersion) => previewPolicy(path, proposal),
  });
  const save = useAppMutation({
    ...useTreeWrite(account, path.workspace_id, path.product_id),
    mutationFn: (proposal: PolicyUpdate) => savePolicy(path, proposal),
    meta: { toast: { success: "Policy saved." } },
  });
  return { preview, save };
}
