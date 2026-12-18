import { requireSuccess } from "./failure";
import {
  acceptRelease,
  releaseAssessment,
  updateRelease,
  updateSprint,
  editObjectiveApiWorkspacesWorkspaceIdProductsProductIdTreeObjectivePut,
  recordBlockerApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdTasksTaskIdBlockersPost as recordBlocker,
  resolveBlockerApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdTasksTaskIdBlockersBlockerIdResolutionPut as resolveBlocker,
  recordNoteApiWorkspacesWorkspaceIdProductsProductIdTreeNotesPost,
  resolveNoteApiWorkspacesWorkspaceIdProductsProductIdTreeNotesNoteIdResolutionPut,
  describeItemApiWorkspacesWorkspaceIdProductsProductIdTreeDescriptionPut,
  duplicateItemApiWorkspacesWorkspaceIdProductsProductIdTreeDuplicatePost,
  orderItemsApiWorkspacesWorkspaceIdProductsProductIdTreeOrderPut,
  moveItemApiWorkspacesWorkspaceIdProductsProductIdTreeMovePut,
  renameItemApiWorkspacesWorkspaceIdProductsProductIdTreeNamePut,
  changeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePost,
  estimatePbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdEstimatePut,
  transferPbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdSprintTransferPut,
  planSprintApiWorkspacesWorkspaceIdProductsProductIdTreeSprintsPost,
  planPbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdSprintPut,
  readTreeApiWorkspacesWorkspaceIdProductsProductIdTreeGet,
  reorderBacklogApiWorkspacesWorkspaceIdProductsProductIdTreeBacklogPut,
  reschedulePbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdReleasePut,
} from "./generated/sdk.gen";
import type {
  DescribeItemApiWorkspacesWorkspaceIdProductsProductIdTreeDescriptionPutData,
  DuplicateItemApiWorkspacesWorkspaceIdProductsProductIdTreeDuplicatePostData,
  AcceptReleaseData,
  UpdateReleaseData,
  UpdateSprintData,
  ObjectiveEdit,
  NewNote,
  SiblingOrder,
  PriorityOrder,
  MoveFeature,
  MovePbi,
  MoveTask,
  RenameItem,
  RenameTask,
  ReleaseAssignment,
  SprintAssignment,
  SprintTransfer,
  Draft,
  ChangeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePostData,
} from "./generated/types.gen";
import { zTreeSnapshot, zItem, zReleaseAssessment } from "./generated/zod.gen";

export type TreeChange = ChangeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePostData["body"];

export async function editObjective(workspace_id: string, product_id: string, body: ObjectiveEdit) {
  const result = await editObjectiveApiWorkspacesWorkspaceIdProductsProductIdTreeObjectivePut({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
}

export async function saveNote(
  workspace_id: string,
  product_id: string,
  change: NewNote | { resolve: string },
) {
  const path = { workspace_id, product_id };
  if ("resolve" in change) {
    const result =
      await resolveNoteApiWorkspacesWorkspaceIdProductsProductIdTreeNotesNoteIdResolutionPut({
        path: { ...path, note_id: change.resolve },
      });
    requireSuccess(result);
  } else {
    const result = await recordNoteApiWorkspacesWorkspaceIdProductsProductIdTreeNotesPost({
      path,
      body: change,
    });
    requireSuccess(result);
  }
}

export type DescriptionEdit =
  DescribeItemApiWorkspacesWorkspaceIdProductsProductIdTreeDescriptionPutData["body"];

export async function describeItem(
  workspace_id: string,
  product_id: string,
  body: DescriptionEdit,
) {
  const result = await describeItemApiWorkspacesWorkspaceIdProductsProductIdTreeDescriptionPut({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
}

export async function readTree(workspace_id: string, product_id: string, signal: AbortSignal) {
  const result = await readTreeApiWorkspacesWorkspaceIdProductsProductIdTreeGet({
    path: { workspace_id, product_id },
    signal,
  });
  requireSuccess(result);
  return zTreeSnapshot.parse(result.data);
}

export async function changeTree(workspace_id: string, product_id: string, body: TreeChange) {
  const result = await changeTreeApiWorkspacesWorkspaceIdProductsProductIdTreePost({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
  return zItem.parse(result.data);
}

export async function reschedulePbi(
  workspace_id: string,
  product_id: string,
  pbi_id: string,
  body: ReleaseAssignment,
) {
  const result =
    await reschedulePbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdReleasePut({
      path: { workspace_id, product_id, pbi_id },
      body,
    });
  requireSuccess(result);
}

function position({ id, priority, release_id }: Draft) {
  return { id, priority, release_id };
}

export async function swapPriority(
  workspace_id: string,
  product_id: string,
  item: Draft,
  neighbor: Draft,
) {
  const result = await reorderBacklogApiWorkspacesWorkspaceIdProductsProductIdTreeBacklogPut({
    path: { workspace_id, product_id },
    body: { item: position(item), neighbor: position(neighbor) },
  });
  requireSuccess(result);
  return result.response?.headers.get("X-Undo-Id") ?? null;
}

export async function createSprint(workspace_id: string, product_id: string, name: string) {
  const result = await planSprintApiWorkspacesWorkspaceIdProductsProductIdTreeSprintsPost({
    path: { workspace_id, product_id },
    body: { name },
  });
  requireSuccess(result);
  return zItem.parse(result.data);
}

export async function transferSprint(
  workspace_id: string,
  product_id: string,
  pbi_id: string,
  body: SprintTransfer,
) {
  const result =
    await transferPbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdSprintTransferPut({
      path: { workspace_id, product_id, pbi_id },
      body,
    });
  requireSuccess(result);
}

export async function assignSprint(
  workspace_id: string,
  product_id: string,
  pbi_id: string,
  body: SprintAssignment,
) {
  const result = await planPbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdSprintPut({
    path: { workspace_id, product_id, pbi_id },
    body,
  });
  requireSuccess(result);
}

export async function estimatePbi(
  workspace_id: string,
  product_id: string,
  item: Draft,
  estimate_minutes: number | null,
) {
  const result = await estimatePbiApiWorkspacesWorkspaceIdProductsProductIdTreePbisPbiIdEstimatePut(
    {
      path: { workspace_id, product_id, pbi_id: item.id },
      body: { expected_minutes: item.estimate_minutes ?? null, estimate_minutes },
    },
  );
  requireSuccess(result);
}

export type Reorder = SiblingOrder | PriorityOrder;
export async function orderItems(workspace_id: string, product_id: string, body: Reorder) {
  const result = await orderItemsApiWorkspacesWorkspaceIdProductsProductIdTreeOrderPut({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
  return result.response?.headers.get("X-Undo-Id") ?? null;
}

export type Move = MoveFeature | MovePbi | MoveTask;
export async function moveItem(workspace_id: string, product_id: string, body: Move) {
  const result = await moveItemApiWorkspacesWorkspaceIdProductsProductIdTreeMovePut({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
  return result.response?.headers.get("X-Undo-Id") ?? null;
}

export async function renameItem(
  workspace_id: string,
  product_id: string,
  body: RenameItem | RenameTask,
) {
  const result = await renameItemApiWorkspacesWorkspaceIdProductsProductIdTreeNamePut({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
}

export type Duplicate =
  DuplicateItemApiWorkspacesWorkspaceIdProductsProductIdTreeDuplicatePostData["body"];
export async function duplicateItem(workspace_id: string, product_id: string, body: Duplicate) {
  const result = await duplicateItemApiWorkspacesWorkspaceIdProductsProductIdTreeDuplicatePost({
    path: { workspace_id, product_id },
    body,
  });
  requireSuccess(result);
  return zItem.parse(result.data);
}

export async function saveBlocker(
  path: { workspace_id: string; product_id: string; pbi_id: string; task_id: string },
  text: string,
  resolve?: string,
) {
  const body = { text };
  const result = resolve
    ? await resolveBlocker({ path: { ...path, blocker_id: resolve }, body })
    : await recordBlocker({ path, body });
  requireSuccess(result);
}

export async function reviseSprint(path: UpdateSprintData["path"], body: UpdateSprintData["body"]) {
  requireSuccess(await updateSprint({ path, body }));
}

export async function reviseRelease(
  path: UpdateReleaseData["path"],
  body: UpdateReleaseData["body"],
) {
  requireSuccess(await updateRelease({ path, body }));
}

export async function inspectRelease(path: AcceptReleaseData["path"], signal: AbortSignal) {
  const response = await releaseAssessment({ path, signal });
  requireSuccess(response);
  return zReleaseAssessment.parse(response.data);
}
export async function confirmRelease(
  path: AcceptReleaseData["path"],
  body: AcceptReleaseData["body"],
) {
  requireSuccess(await acceptRelease({ path, body }));
}
