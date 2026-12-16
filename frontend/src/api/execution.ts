import { requireSuccess } from "./failure";
import {
  getExecutionApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdExecutionGet as read,
  changeExecutionApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdExecutionPost as change,
} from "./generated/sdk.gen";
import type { ExecutionEdit } from "./generated/types.gen";
import type { DraftPath } from "./specification";
import { zExecution } from "./generated/zod.gen";

export async function readExecution(path: DraftPath, signal: AbortSignal) {
  const result = await read({ path, signal });
  requireSuccess(result);
  return zExecution.parse(result.data);
}

export async function changeExecution(path: DraftPath, body: ExecutionEdit) {
  const result = await change({ path, body });
  requireSuccess(result);
  return zExecution.parse(result.data);
}
