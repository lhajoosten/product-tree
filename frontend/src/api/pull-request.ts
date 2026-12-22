import { requireSuccess } from "./failure";
import {
  lookupPullRequestApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestGet as lookup,
  listPullRequestAssociationsApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestAssociationsGet as list,
  putPullRequestAssociationApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestAssociationsPut as put,
  deletePullRequestAssociationApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestAssociationsDelete as remove,
} from "./generated/sdk.gen";
import { zAssociationList, zPullRequestView } from "./generated/zod.gen";
import type { AssociationChange } from "./generated/types.gen";
import type { DraftPath } from "./specification";

export async function lookupPullRequest(path: DraftPath, url: string, taskId?: string) {
  const result = await lookup({ path, query: { url, task_id: taskId } });
  requireSuccess(result);
  return zPullRequestView.parse(result.data);
}

export async function listPullRequestAssociations(
  path: DraftPath,
  url: string,
  taskId?: string,
  branch?: string,
) {
  const result = await list({ path, query: { url, task_id: taskId, branch } });
  requireSuccess(result);
  return zAssociationList.parse(result.data);
}

export async function changePullRequestAssociation(
  path: DraftPath,
  body: AssociationChange,
  removeLink: boolean,
) {
  const result = removeLink ? await remove({ path, body }) : await put({ path, body });
  requireSuccess(result);
}
