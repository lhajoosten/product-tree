import { requireSuccess } from "./failure";
import {
  reviewImpactApiWorkspacesWorkspaceIdProductsProductIdTreeImpactPost,
  retireItemApiWorkspacesWorkspaceIdProductsProductIdTreeRetirePut,
  recoveryItemsApiWorkspacesWorkspaceIdProductsProductIdTreeRecoveryGet,
} from "./generated/sdk.gen";
import type { Retire, RetirementTarget } from "./generated/types.gen";
import { zImpact, zRecoveryEntry } from "./generated/zod.gen";

type Path = { workspace_id: string; product_id: string };

export async function reviewImpact(path: Path, body: RetirementTarget, signal: AbortSignal) {
  const result = await reviewImpactApiWorkspacesWorkspaceIdProductsProductIdTreeImpactPost({
    path,
    body,
    signal,
  });
  requireSuccess(result);
  return zImpact.parse(result.data);
}
export async function retire(path: Path, body: Retire) {
  const result = await retireItemApiWorkspacesWorkspaceIdProductsProductIdTreeRetirePut({
    path,
    body,
  });
  requireSuccess(result);
  return zRecoveryEntry.parse(result.data);
}
export async function recovery(path: Path, signal: AbortSignal) {
  const result = await recoveryItemsApiWorkspacesWorkspaceIdProductsProductIdTreeRecoveryGet({
    path,
    signal,
  });
  requireSuccess(result);
  return zRecoveryEntry.array().parse(result.data);
}
