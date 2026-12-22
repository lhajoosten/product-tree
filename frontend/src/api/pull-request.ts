import { requireSuccess } from "./failure";
import { lookupPullRequestApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdPullRequestGet as lookup } from "./generated/sdk.gen";
import { zPullRequestView } from "./generated/zod.gen";
import type { DraftPath } from "./specification";

export async function lookupPullRequest(path: DraftPath, url: string, taskId?: string) {
  const result = await lookup({ path, query: { url, task_id: taskId } });
  requireSuccess(result);
  return zPullRequestView.parse(result.data);
}
