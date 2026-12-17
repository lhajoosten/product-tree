import type { SetupStart, SetupPassword } from "./generated/types.gen";
import {
  installationStatusApiAuthSetupInstallationPost,
  installApiAuthSetupInstallPost,
  setupNameApiAuthSetupNamePost,
  startSetupApiAuthSetupStartPost,
  setupStatusApiAuthSetupStatusPost,
  setupEmailApiAuthSetupEmailPost,
  confirmSetupEmailApiAuthSetupConfirmPost,
  setupPasskeyOptionsApiAuthSetupPasskeyOptionsPost,
  setupPasskeyApiAuthSetupPasskeyVerifyPost,
  setupAuthenticatorApiAuthSetupAuthenticatorPost,
  setupPasswordApiAuthSetupPasswordPost,
  acceptSetupApiAuthSetupAcceptPost,
} from "./generated/sdk.gen";
import {
  zInstallation,
  zSetupStatus,
  zAuthenticatorSetup,
  zIssuedCodes,
} from "./generated/zod.gen";
import { requireSuccess } from "./failure";
import { createPasskeyResponse } from "./identity";

export async function firstRun(signal: AbortSignal) {
  const result = await installationStatusApiAuthSetupInstallationPost({ signal });
  requireSuccess(result);
  const installation = zInstallation.parse(result.data);
  if (installation.mode === "initialized") return null;
  const pending = installation.mode === "claimed" ? await resumeSetup(signal) : null;
  return { installation, pending };
}

export async function startInstallation(secret?: string) {
  const result = await installApiAuthSetupInstallPost({ body: { secret } });
  requireSuccess(result);
  return zSetupStatus.parse(result.data);
}

export async function beginSetup(body: SetupStart) {
  const response = await startSetupApiAuthSetupStartPost({ body });
  requireSuccess(response);
  return zSetupStatus.parse(response.data);
}

export async function resumeSetup(signal?: AbortSignal) {
  const response = await setupStatusApiAuthSetupStatusPost({ signal });
  requireSuccess(response);
  return zSetupStatus.nullable().parse(response.data);
}

export async function sendSetupEmail(id: string, email: string) {
  requireSuccess(await setupEmailApiAuthSetupEmailPost({ body: { id, email } }));
}

export async function verifySetupEmail(id: string, code: string) {
  requireSuccess(await confirmSetupEmailApiAuthSetupConfirmPost({ body: { id, code } }));
}

export async function enrollPasskey(id: string) {
  const start = await setupPasskeyOptionsApiAuthSetupPasskeyOptionsPost({ body: { id } });
  requireSuccess(start);
  const credential = await createPasskeyResponse(start.data);
  const result = await setupPasskeyApiAuthSetupPasskeyVerifyPost({ body: { id, ...credential } });
  requireSuccess(result);
  return zIssuedCodes.parse(result.data).codes;
}

export async function enrollAuthenticator(id: string) {
  const result = await setupAuthenticatorApiAuthSetupAuthenticatorPost({ body: { id } });
  requireSuccess(result);
  return zAuthenticatorSetup.parse(result.data);
}

export async function enrollPassword(body: SetupPassword) {
  const result = await setupPasswordApiAuthSetupPasswordPost({ body });
  requireSuccess(result);
  return zIssuedCodes.parse(result.data).codes;
}

export async function acceptSetup(id: string) {
  requireSuccess(await acceptSetupApiAuthSetupAcceptPost({ body: { id } }));
}

export async function saveSetupName(id: string, name: string, workspaceName?: string) {
  requireSuccess(
    await setupNameApiAuthSetupNamePost({ body: { id, name, workspace_name: workspaceName } }),
  );
}
