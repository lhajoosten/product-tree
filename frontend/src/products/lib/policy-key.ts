import { productKey } from "../../api/query";
import { type PolicyPath } from "../../api/policy";

export function policyKey(account: string, path: PolicyPath) {
  return [...productKey(account, path.workspace_id, path.product_id), "policy"];
}
