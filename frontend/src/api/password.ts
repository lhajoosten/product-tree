import { z } from "zod";
import { requireSuccess } from "./failure";
import { zChallenge, zPasswordStatus, zAuthenticatorSetup } from "./generated/zod.gen";
import {
  passwordEnabledApiAuthPasswordGet,
  requestResetApiAuthPasswordResetRequestPost,
  confirmResetApiAuthPasswordResetConfirmPost,
  passwordStartApiAuthPasswordStartPost,
  passwordVerifyApiAuthPasswordVerifyPost,
  passwordCancelApiAuthPasswordCancelPost,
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

export async function passwordEnabled(signal: AbortSignal) {
  const result = await passwordEnabledApiAuthPasswordGet({ signal });
  requireSuccess(result);
  return z.boolean().parse(result.data);
}

export type Purpose = "sign_in" | "reauthenticate";
export async function passwordStart(purpose: Purpose, email: string, password: string) {
  const result = await passwordStartApiAuthPasswordStartPost({
    body: { purpose, email, password },
  });
  requireSuccess(result);
  return zChallenge.parse(result.data).challenge_id;
}
export async function passwordVerify(purpose: Purpose, challenge_id: string, code: string) {
  requireSuccess(
    await passwordVerifyApiAuthPasswordVerifyPost({ body: { purpose, challenge_id, code } }),
  );
}
export async function passwordCancel(challenge_id: string) {
  requireSuccess(await passwordCancelApiAuthPasswordCancelPost({ body: { challenge_id } }));
}

export async function requestReset(email: string) {
  requireSuccess(await requestResetApiAuthPasswordResetRequestPost({ body: { email } }));
}

export async function confirmReset(token: string, password: string, code: string) {
  requireSuccess(
    await confirmResetApiAuthPasswordResetConfirmPost({ body: { token, password, code } }),
  );
}
