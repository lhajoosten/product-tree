import { z } from "zod";
import { requireSuccess } from "./failure";
import { zEmailStatus } from "./generated/zod.gen";
import {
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
