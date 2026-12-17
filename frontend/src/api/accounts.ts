import { z } from "zod";
import { requireSuccess } from "./failure";
import { createPasskeyResponse } from "./identity";
import { zPasskeyList, zEmailStatus } from "./generated/zod.gen";
import {
  getPasskeysApiAccountsMePasskeysGet,
  beginPasskeyApiAccountsMePasskeysOptionsPost,
  addPasskeyApiAccountsMePasskeysVerifyPost,
  updatePasskeyApiAccountsMePasskeysIdentifierPatch,
  removePasskeyApiAccountsMePasskeysIdentifierRevokePost,
  getProfileEmailApiAccountsMeEmailGet,
  requestProfileEmailApiAccountsMeEmailRequestPost,
  confirmProfileEmailApiAccountsMeEmailConfirmPost,
  updateProfileApiAccountsMePatch,
} from "./generated/sdk.gen";

export async function updateDisplayName(accountId: string, name: string) {
  requireSuccess(
    await updateProfileApiAccountsMePatch({
      body: { expected_account_id: accountId, name },
    }),
  );
}

export async function getProfileEmail(accountId: string, signal: AbortSignal) {
  const result = await getProfileEmailApiAccountsMeEmailGet({ signal });
  requireSuccess(result);
  return zEmailStatus.extend({ account_id: z.literal(accountId) }).parse(result.data);
}

export async function requestEmail(expected_account_id: string, email: string) {
  requireSuccess(
    await requestProfileEmailApiAccountsMeEmailRequestPost({
      body: { expected_account_id, email },
    }),
  );
}

export async function confirmEmail(expected_account_id: string, code: string) {
  requireSuccess(
    await confirmProfileEmailApiAccountsMeEmailConfirmPost({ body: { expected_account_id, code } }),
  );
}

export async function getPasskeys(accountId: string, signal: AbortSignal) {
  const result = await getPasskeysApiAccountsMePasskeysGet({ signal });
  requireSuccess(result);
  return zPasskeyList.extend({ account_id: z.literal(accountId) }).parse(result.data);
}

export async function addPasskey(expected_account_id: string, label: string) {
  const start = await beginPasskeyApiAccountsMePasskeysOptionsPost({
    body: { expected_account_id },
  });
  requireSuccess(start);
  const response = await createPasskeyResponse(start.data);
  requireSuccess(
    await addPasskeyApiAccountsMePasskeysVerifyPost({
      body: { ...response, expected_account_id, label },
    }),
  );
}

export async function renamePasskey(
  expected_account_id: string,
  identifier: string,
  label: string,
) {
  requireSuccess(
    await updatePasskeyApiAccountsMePasskeysIdentifierPatch({
      path: { identifier },
      body: { expected_account_id, label },
    }),
  );
}

export async function revokePasskey(expected_account_id: string, identifier: string) {
  requireSuccess(
    await removePasskeyApiAccountsMePasskeysIdentifierRevokePost({
      path: { identifier },
      body: { expected_account_id },
    }),
  );
}
