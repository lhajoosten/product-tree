import { requireSuccess } from "./failure";
import {
  askSpecification as ask,
  getSpecificationApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdSpecificationGet as read,
  editSpecificationApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdSpecificationPut as edit,
} from "./generated/sdk.gen";
import type { SpecificationEdit, TaskEdit, GoalEdit } from "./generated/types.gen";
import { zAnswer, zSpecification } from "./generated/zod.gen";

export type DraftPath = { workspace_id: string; product_id: string; pbi_id: string };
export type DraftEdit = SpecificationEdit | TaskEdit | GoalEdit;

export async function readSpecification(path: DraftPath, signal: AbortSignal) {
  const result = await read({ path, signal });
  requireSuccess(result);
  return zSpecification.parse(result.data);
}

export async function saveSpecification(path: DraftPath, body: DraftEdit) {
  const result = await edit({ path, body });
  requireSuccess(result);
  return zSpecification.parse(result.data);
}

export async function askSpecification(
  path: DraftPath,
  revision: number,
  question: string,
  signal: AbortSignal,
) {
  const result = await ask({ path, body: { revision, question }, signal });
  requireSuccess(result);
  const answer = zAnswer.parse(result.data);
  if (answer.revision !== revision) throw new Error("Unexpected specification revision");
  return answer.text;
}
