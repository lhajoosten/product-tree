import type { Action, Stage } from "../../../api/generated/types.gen";
import type { DraftPath } from "../../../api/specification";
import { readExecution } from "../../../api/execution";
import { defineQuery, productKey } from "../../../core/query/query";

export function execution(accountId: string, path: DraftPath) {
  return defineQuery(
    [...productKey(accountId, path.workspace_id, path.product_id), "execution", path.pbi_id],
    (signal) => readExecution(path, signal),
    0,
  );
}

export const stages: Record<Stage, string> = {
  draft: "Draft",
  ready: "Ready",
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  completed: "Completed",
  implemented: "Implemented",
  ready_for_test: "Ready for test",
  approved_for_release: "Approved for release",
  done: "Done",
  cancelled: "Cancelled",
};
export const labels: Record<Action, string> = {
  ready: "Mark ready",
  start: "Start work",
  submit: "Submit for review",
  submit_non_code: "Submit non-code evidence",
  request_changes: "Request changes",
  complete: "Confirm implementation",
  reopen: "Reopen",
  cancel: "Cancel work",
  restore: "Restore",
};
