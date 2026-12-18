import { requireSuccess } from "./failure";
import { captureIdea, changeIdea, ideaHistory } from "./generated/sdk.gen";
import type { IdeaInput, ChangeIdeaData, IdeaHistoryData } from "./generated/types.gen";
import { zIdeaHistoryResponse } from "./generated/zod.gen";
export async function history(path: IdeaHistoryData["path"], signal: AbortSignal) {
  const result = await ideaHistory({ path, signal });
  requireSuccess(result);
  return zIdeaHistoryResponse.parse(result.data);
}
export type Change = { body: IdeaInput } | { id: string; body: ChangeIdeaData["body"] };
export async function saveIdea(workspace_id: string, product_id: string, change: Change) {
  const path = { workspace_id, product_id };
  if ("id" in change)
    requireSuccess(await changeIdea({ path: { ...path, idea_id: change.id }, body: change.body }));
  else requireSuccess(await captureIdea({ path, body: change.body }));
}
