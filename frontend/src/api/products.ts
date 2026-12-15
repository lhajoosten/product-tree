import type { CardBackground } from "./generated/types.gen";
import { ApiRequestError, requireSuccess } from "./failure";
import {
  createProductApiWorkspacesWorkspaceIdProductsPost,
  getProductApiWorkspacesWorkspaceIdProductsProductIdGet,
  listProductsApiWorkspacesWorkspaceIdProductsGet,
} from "./generated/sdk.gen";
import { zProductSummary } from "./generated/zod.gen";

export async function listProducts(workspaceId: string, signal?: AbortSignal) {
  const result = await listProductsApiWorkspacesWorkspaceIdProductsGet({
    path: { workspace_id: workspaceId },
    signal,
  });
  requireSuccess(result);
  return zProductSummary.array().parse(result.data);
}

export async function readProduct(workspaceId: string, productId: string, signal: AbortSignal) {
  const result = await getProductApiWorkspacesWorkspaceIdProductsProductIdGet({
    path: { workspace_id: workspaceId, product_id: productId },
    signal,
  });
  requireSuccess(result);
  return zProductSummary.parse(result.data);
}

export async function createProduct(workspaceId: string, name: string, background: CardBackground) {
  const result = await createProductApiWorkspacesWorkspaceIdProductsPost({
    path: { workspace_id: workspaceId },
    body: { name, background },
  });
  requireSuccess(result);
  const product = zProductSummary.safeParse(result.data);
  if (!product.success) throw new ApiRequestError(undefined, result.response);
  return product.data;
}
