import { requireSuccess } from "./failure";
import {
  savedBranchesApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdBranchLinksGet as saved,
  lookupBranchApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdBranchGet as lookup,
  putBranchApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdBranchPut as put,
  deleteBranchApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdBranchDelete as remove,
} from "./generated/sdk.gen";
import {
  zBranchView,
  zSavedBranchesApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdBranchLinksGetResponse,
} from "./generated/zod.gen";
import type { BranchChange } from "./generated/types.gen";
import type { DraftPath } from "./specification";
export async function savedBranches(path: DraftPath, taskId?: string) {
  const result = await saved({ path, query: { task_id: taskId } });
  requireSuccess(result);
  return zSavedBranchesApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdBranchLinksGetResponse.parse(
    result.data,
  );
}
export async function lookupBranch(path: DraftPath, ref: string, taskId?: string) {
  const result = await lookup({ path, query: { ref, task_id: taskId } });
  requireSuccess(result);
  return zBranchView.parse(result.data);
}
export async function changeBranch(path: DraftPath, body: BranchChange, removeLink: boolean) {
  const result = removeLink ? await remove({ path, body }) : await put({ path, body });
  requireSuccess(result);
}
