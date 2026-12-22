import { requireSuccess } from "./failure";
import {
  createPrIntentApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestIntentsPost as create,
  getPrIntentStatusApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestIntentsIntentIdGet as status,
  preflightPrIntentApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestIntentsIntentIdPreflightPost as preflight,
  cancelPrIntentApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestIntentsIntentIdCancelPost as cancel,
  confirmPrIntentApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestIntentsIntentIdConfirmPost as confirm,
  reconcilePrIntentApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestIntentsIntentIdReconcilePost as reconcile,
} from "./generated/sdk.gen";
import { zIntentView, zIntentStatus, zPreflight, zOperationView } from "./generated/zod.gen";
import type { IntentRequest } from "./generated/types.gen";
import type { DraftPath } from "./specification";

export async function createIntent(path: DraftPath, body: IntentRequest) {
  const result = await create({ path, body });
  requireSuccess(result);
  return zIntentView.parse(result.data);
}

function intentPath(path: DraftPath, id: string) {
  return { ...path, intent_id: id };
}

export async function intentStatus(path: DraftPath, id: string) {
  const result = await status({ path: intentPath(path, id) });
  requireSuccess(result);
  return zIntentStatus.parse(result.data);
}

export async function preflightIntent(path: DraftPath, id: string) {
  const result = await preflight({ path: intentPath(path, id) });
  requireSuccess(result);
  return zPreflight.parse(result.data);
}

export async function cancelIntent(path: DraftPath, id: string) {
  const result = await cancel({ path: intentPath(path, id) });
  requireSuccess(result);
  return zIntentView.parse(result.data);
}

export async function confirmIntent(path: DraftPath, id: string) {
  const result = await confirm({ path: intentPath(path, id), body: { confirm: true } });
  requireSuccess(result);
  return zOperationView.parse(result.data);
}

export async function reconcileIntent(path: DraftPath, id: string, number: number) {
  const result = await reconcile({ path: intentPath(path, id), body: { confirm: true, number } });
  requireSuccess(result);
  return zOperationView.parse(result.data);
}
