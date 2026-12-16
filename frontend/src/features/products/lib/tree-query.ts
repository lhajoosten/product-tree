import { productKey, routeQuery } from "../../../core/query/query";
import { readTree } from "../../../api/tree";

export function treeQuery(accountId: string, workspaceId: string, productId: string) {
  return routeQuery([...productKey(accountId, workspaceId, productId), "tree"], (signal) =>
    readTree(workspaceId, productId, signal),
  );
}
