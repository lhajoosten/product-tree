import { productKey } from "@/core/query/query";
import type { DraftPath } from "@/api/specification";
export function versionsKey(accountId: string, path: DraftPath) {
  return [...productKey(accountId, path.workspace_id, path.product_id), "versions", path.pbi_id];
}
