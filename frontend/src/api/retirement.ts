import { requireSuccess } from "./failure";
import {
  workspaceRecoveryApiWorkspacesWorkspaceIdRecoveryGet,
  restoreWorkspaceItemApiWorkspacesWorkspaceIdRecoveryRecordIdPut,
  restoreItemApiWorkspacesWorkspaceIdProductsProductIdTreeRecoveryRecordIdPut,
  undoChangeApiWorkspacesWorkspaceIdProductsProductIdTreeUndoTokenPost,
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
  return {
    ...zRecoveryEntry.parse(result.data),
    undo: result.response?.headers.get("X-Undo-Id") ?? null,
  };
}
export async function recovery(path: Path, signal: AbortSignal) {
  const result = await recoveryItemsApiWorkspacesWorkspaceIdProductsProductIdTreeRecoveryGet({
    path,
    signal,
  });
  requireSuccess(result);
  return zRecoveryEntry.array().parse(result.data);
}

export async function workspaceRecovery(workspace_id: string, signal: AbortSignal) {
  const result = await workspaceRecoveryApiWorkspacesWorkspaceIdRecoveryGet({
    path: { workspace_id },
    signal,
  });
  requireSuccess(result);
  return zRecoveryEntry.array().parse(result.data);
}
export async function restore(workspace_id: string, record_id: string, product_id?: string) {
  const result = product_id
    ? await restoreItemApiWorkspacesWorkspaceIdProductsProductIdTreeRecoveryRecordIdPut({
        path: { workspace_id, record_id, product_id },
      })
    : await restoreWorkspaceItemApiWorkspacesWorkspaceIdRecoveryRecordIdPut({
        path: { workspace_id, record_id },
      });
  requireSuccess(result);
}

export async function undo(path: Path, token: string) {
  const result = await undoChangeApiWorkspacesWorkspaceIdProductsProductIdTreeUndoTokenPost({
    path: { ...path, token },
  });
  requireSuccess(result);
}
