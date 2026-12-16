import { defineQuery, productKey, useAppMutation, useAppQuery } from "../api/query";
import type { PolicyUpdate, PolicyVersion } from "../api/generated/types.gen";
import { previewPolicy, readPolicy, savePolicy, type PolicyPath } from "../api/policy";
import { useTreeWrite } from "./treeQuery";

function policyKey(account: string, path: PolicyPath) {
  return [...productKey(account, path.workspace_id, path.product_id), "policy"];
}

export function usePolicy(account: string, path: PolicyPath) {
  return useAppQuery(
    defineQuery(policyKey(account, path), (signal) => readPolicy(path, signal)),
    false,
  );
}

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
