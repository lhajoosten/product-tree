import { defineQuery, productKey } from "../../../core/query/query";
import { readSpecification, type DraftPath } from "../../../api/specification";

export function specification(accountId: string, path: DraftPath) {
  const { workspace_id, product_id, pbi_id } = path;
  return defineQuery(
    [...productKey(accountId, workspace_id, product_id), "specification", pbi_id],
    (signal) => readSpecification(path, signal),
    Infinity,
  );
}
