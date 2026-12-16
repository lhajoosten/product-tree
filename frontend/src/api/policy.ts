import { requireSuccess } from "./failure";
import {
  readPolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyGet,
  previewPolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyPreviewPost,
  savePolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyPut,
} from "./generated/sdk.gen";
import type { PolicyUpdate, PolicyVersion } from "./generated/types.gen";
import {
  zPolicyVersion,
  zPreviewPolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyPreviewPostResponse,
} from "./generated/zod.gen";

export type PolicyPath = { workspace_id: string; product_id: string };

export async function readPolicy(path: PolicyPath, signal: AbortSignal) {
  const result = await readPolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyGet({
    path,
    signal,
  });
  requireSuccess(result);
  return zPolicyVersion.parse(result.data);
}

export async function previewPolicy(path: PolicyPath, body: PolicyVersion) {
  const result = await previewPolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyPreviewPost({
    path,
    body,
  });
  requireSuccess(result);
  return zPreviewPolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyPreviewPostResponse.parse(
    result.data,
  );
}

export async function savePolicy(path: PolicyPath, body: PolicyUpdate) {
  const result = await savePolicyApiWorkspacesWorkspaceIdProductsProductIdPolicyPut({ path, body });
  requireSuccess(result);
  return zPolicyVersion.parse(result.data);
}
