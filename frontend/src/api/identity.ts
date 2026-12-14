import { z } from "zod";

import {
  acceptInvitationApiWorkspacesAcceptInvitationPost,
  completeReauthenticationApiAuthReauthenticationVerifyPost,
  completeRegistrationApiAuthRegistrationVerifyPost,
  completeSignInApiAuthSignInVerifyPost,
  createWorkspaceApiWorkspacesPost,
  getBrowserSessionApiAuthSessionGet,
  getWorkspaceApiWorkspacesWorkspaceIdGet,
  issueInvitationApiWorkspacesWorkspaceIdInvitationsPost,
  listMembersApiWorkspacesWorkspaceIdMembersGet,
  logoutApiAuthSessionDelete,
  removeMemberApiWorkspacesWorkspaceIdMembersMemberIdDelete,
  renameWorkspaceApiWorkspacesWorkspaceIdPatch,
  startReauthenticationApiAuthReauthenticationOptionsPost,
  startRegistrationApiAuthRegistrationOptionsPost,
  startSignInApiAuthSignInOptionsPost,
  updateMemberApiWorkspacesWorkspaceIdMembersMemberIdPatch,
} from "./generated/sdk.gen";
import type { Options, Role } from "./generated/types.gen";
import {
  zGrantToken,
  zMemberSummary,
  zOptions,
  zSessionSummary,
  zWorkspaceSummary,
} from "./generated/zod.gen";

export class IdentityRequestError extends Error {
  readonly status: number | undefined;

  constructor(status: number | undefined) {
    super("The identity request could not be completed.");
    this.status = status;
  }
}

function requireSuccess(result: { response?: Response }) {
  if (result.response?.ok !== true) throw new IdentityRequestError(result.response?.status);
}

const descriptor = z.object({
  type: z.literal("public-key"),
  id: z.string(),
  transports: z.array(z.string()).optional(),
});

const creationOptions = z.object({
  challenge: z.string(),
  rp: z.object({ id: z.string(), name: z.string() }),
  user: z.object({ id: z.string(), name: z.string(), displayName: z.string() }),
  pubKeyCredParams: z.array(z.object({ type: z.literal("public-key"), alg: z.number() })),
  timeout: z.number().optional(),
  attestation: z.literal("none").optional(),
  authenticatorSelection: z.object({
    residentKey: z.literal("required"),
    userVerification: z.literal("required"),
    requireResidentKey: z.boolean().optional(),
  }),
});

const requestOptions = z.object({
  challenge: z.string(),
  rpId: z.string(),
  timeout: z.number().optional(),
  userVerification: z.literal("required"),
  allowCredentials: z.array(descriptor).optional(),
});

function credentialResponse(options: Options, credential: Credential | null) {
  if (!(credential instanceof PublicKeyCredential)) {
    throw new Error("The browser did not return a passkey.");
  }
  return { ceremony_id: options.ceremony_id, credential_json: JSON.stringify(credential.toJSON()) };
}

function requireBrowserPasskeys() {
  if (
    !globalThis.isSecureContext ||
    typeof Reflect.get(globalThis, "PublicKeyCredential") !== "function"
  ) {
    throw new Error("This browser cannot use passkeys here. Use a supported browser over HTTPS.");
  }
}

export async function registerPasskey(token: string, name?: string) {
  requireBrowserPasskeys();
  const start = await startRegistrationApiAuthRegistrationOptionsPost({ body: { token, name } });
  requireSuccess(start);
  const options = zOptions.parse(start.data);
  const json: unknown = JSON.parse(options.public_key_json);
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(creationOptions.parse(json));
  const credential = await navigator.credentials.create({ publicKey });
  requireSuccess(
    await completeRegistrationApiAuthRegistrationVerifyPost({
      body: credentialResponse(options, credential),
    }),
  );
}

export async function signInWithPasskey(reauthenticate = false) {
  requireBrowserPasskeys();
  const start = reauthenticate
    ? await startReauthenticationApiAuthReauthenticationOptionsPost()
    : await startSignInApiAuthSignInOptionsPost();
  requireSuccess(start);
  const options = zOptions.parse(start.data);
  const json: unknown = JSON.parse(options.public_key_json);
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(requestOptions.parse(json));
  const body = credentialResponse(options, await navigator.credentials.get({ publicKey }));
  const result = reauthenticate
    ? await completeReauthenticationApiAuthReauthenticationVerifyPost({ body })
    : await completeSignInApiAuthSignInVerifyPost({ body });
  requireSuccess(result);
}

export async function getSession(signal?: AbortSignal) {
  const result = await getBrowserSessionApiAuthSessionGet({ signal });
  if (result.response?.status === 401) return null;
  requireSuccess(result);
  return zSessionSummary.parse(result.data);
}

export async function logout() {
  requireSuccess(await logoutApiAuthSessionDelete());
}

export async function createWorkspace(name: string) {
  const result = await createWorkspaceApiWorkspacesPost({ body: { name } });
  requireSuccess(result);
  return zWorkspaceSummary.parse(result.data);
}

export async function acceptInvitation(token: string) {
  requireSuccess(await acceptInvitationApiWorkspacesAcceptInvitationPost({ body: { token } }));
}

export async function readWorkspace(workspaceId: string, signal?: AbortSignal) {
  const result = await getWorkspaceApiWorkspacesWorkspaceIdGet({
    path: { workspace_id: workspaceId },
    signal,
  });
  requireSuccess(result);
  return zWorkspaceSummary.parse(result.data);
}

export async function renameWorkspace(workspaceId: string, name: string) {
  requireSuccess(
    await renameWorkspaceApiWorkspacesWorkspaceIdPatch({
      path: { workspace_id: workspaceId },
      body: { name },
    }),
  );
}

export async function listMembers(workspaceId: string, signal?: AbortSignal) {
  const result = await listMembersApiWorkspacesWorkspaceIdMembersGet({
    path: { workspace_id: workspaceId },
    signal,
  });
  requireSuccess(result);
  return z.array(zMemberSummary).parse(result.data);
}

export async function issueInvitation(workspaceId: string, role: Role) {
  const result = await issueInvitationApiWorkspacesWorkspaceIdInvitationsPost({
    path: { workspace_id: workspaceId },
    body: { role },
  });
  requireSuccess(result);
  return zGrantToken.parse(result.data).token;
}

export async function changeMember(workspaceId: string, memberId: string, role: Role) {
  requireSuccess(
    await updateMemberApiWorkspacesWorkspaceIdMembersMemberIdPatch({
      path: { workspace_id: workspaceId, member_id: memberId },
      body: { role },
    }),
  );
}

export async function removeMember(workspaceId: string, memberId: string) {
  requireSuccess(
    await removeMemberApiWorkspacesWorkspaceIdMembersMemberIdDelete({
      path: { workspace_id: workspaceId, member_id: memberId },
    }),
  );
}
