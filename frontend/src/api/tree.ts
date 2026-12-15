import { requireSuccess } from "./failure";
import {
  changeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePost,
  readTreeApiWorkspacesWorkspaceIdProductsProductIdTreeGet,
} from "./generated/sdk.gen";
import type { ChangeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePostData } from "./generated/types.gen";
import { zTreeSnapshot, zItem } from "./generated/zod.gen";

export type TreeChange = ChangeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePostData["body"];

export async function readTree(workspace_id: string, product_id: string, signal: AbortSignal) {
  const result = await readTreeApiWorkspacesWorkspaceIdProductsProductIdTreeGet({
    path: { workspace_id, product_id },
    signal,
  });
  requireSuccess(result);
  return zTreeSnapshot.parse(result.data);
}

export async function changeTree(workspace_id: string, product_id: string, body: TreeChange) {
  const result = await changeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePost({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
  return zItem.parse(result.data);
}
