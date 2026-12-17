import { z } from "zod";
import { requireSuccess } from "./failure";
import { zPasswordStatus, zAuthenticatorSetup } from "./generated/zod.gen";
import {
  getPasswordApiAccountsMePasswordGet,
  startPasswordApiAccountsMePasswordSetupPost,
  confirmPasswordApiAccountsMePasswordConfirmPost,
  cancelPasswordApiAccountsMePasswordCancelPost,
  deletePasswordApiAccountsMePasswordRemovePost,
} from "./generated/sdk.gen";

export async function getPassword(accountId: string, signal: AbortSignal) {
  const result = await getPasswordApiAccountsMePasswordGet({ signal });
  requireSuccess(result);
  return zPasswordStatus.extend({ account_id: z.literal(accountId) }).parse(result.data);
}
export async function startPassword(expected_account_id: string, version: string | null) {
  const result = await startPasswordApiAccountsMePasswordSetupPost({
    body: { expected_account_id, version },
  });
  requireSuccess(result);
  return zAuthenticatorSetup.parse(result.data);
}
export async function confirmPassword(
  expected_account_id: string,
  setup_id: string,
  password: string,
  code: string,
) {
  requireSuccess(
    await confirmPasswordApiAccountsMePasswordConfirmPost({
      body: { expected_account_id, setup_id, password, code },
    }),
  );
}
export async function cancelPassword(expected_account_id: string, setup_id: string) {
  requireSuccess(
    await cancelPasswordApiAccountsMePasswordCancelPost({
      body: { expected_account_id, setup_id },
    }),
  );
}
export async function removePassword(expected_account_id: string, version: string) {
  requireSuccess(
    await deletePasswordApiAccountsMePasswordRemovePost({ body: { expected_account_id, version } }),
  );
}
