import { workspaceKey } from "../../identity/lib/workspace-query";
import { productKey, routeQuery } from "../../../core/query/query";
import { readProduct, listProducts } from "../../../api/products";

export function productsQuery(account: string, workspace: string) {
  return routeQuery([...workspaceKey(account, workspace), "products"], (signal) =>
    listProducts(workspace, signal),
  );
}

export function productQuery(account: string, workspace: string, product: string) {
  return routeQuery([...productKey(account, workspace, product), "detail"], (signal) =>
    readProduct(workspace, product, signal),
  );
}
