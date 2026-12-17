import { z } from "zod";
import {
  getCodesApiAccountsMeRecoveryCodesGet,
  replaceCodesApiAccountsMeRecoveryCodesPost,
} from "./generated/sdk.gen";
import { zCodeStatus, zIssuedCodes } from "./generated/zod.gen";
import type { CodeStatus } from "./generated/types.gen";
import { requireSuccess } from "./failure";

export async function getRecoveryCodes(accountId: string, signal: AbortSignal) {
  const result = await getCodesApiAccountsMeRecoveryCodesGet({ signal });
  requireSuccess(result);
  return zCodeStatus.extend({ account_id: z.literal(accountId) }).parse(result.data);
}

export async function issueRecoveryCodes(status: CodeStatus) {
  const result = await replaceCodesApiAccountsMeRecoveryCodesPost({
    body: { expected_account_id: status.account_id, generation: status.generation },
  });
  requireSuccess(result);
  return zIssuedCodes.parse(result.data);
}
