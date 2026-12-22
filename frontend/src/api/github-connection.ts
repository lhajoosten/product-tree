import { z } from "zod";
import { requireSuccess } from "./failure";
import {
  githubStatusApiWorkspacesWorkspaceIdProductsProductIdGithubConnectionGet as status,
  disconnectGithubApiWorkspacesWorkspaceIdProductsProductIdGithubConnectionDisconnectPost as disconnect,
  disconnectGithubAuthorizationApiWorkspacesWorkspaceIdProductsProductIdGithubAuthorizationDisconnectPost as revoke,
  revisionsApiWorkspacesWorkspaceIdProductsProductIdGithubConsentsRevisionsGet as revisions,
  beginApiWorkspacesWorkspaceIdProductsProductIdGithubConsentsPost as begin,
  pendingApiWorkspacesWorkspaceIdProductsProductIdGithubConsentsPendingGet as pending,
  confirmCandidateApiWorkspacesWorkspaceIdProductsProductIdGithubConsentsPendingPendingIdConfirmPost as confirm,
  cancelApiWorkspacesWorkspaceIdProductsProductIdGithubConsentsPendingPendingIdDelete as cancel,
} from "./generated/sdk.gen";
import {
  zGitHubStatus,
  zPendingConsent,
  zRevisions,
  zAuthorizationStart,
} from "./generated/zod.gen";
import type { ConfirmCandidate, GitHubConsentFlow } from "./generated/types.gen";

export type GitHubPath = { workspace_id: string; product_id: string };
export type GitHubDisconnectTarget = "repository" | "authorization";

export async function readGitHub(path: GitHubPath, signal: AbortSignal) {
  const [connection, consents] = await Promise.all([
    status({ path, signal }),
    pending({ path, signal }),
  ]);
  requireSuccess(connection);
  const local = zGitHubStatus.parse(connection.data);
  if (consents.response?.status === 503) {
    return { connection: local, pending: [], pendingUnavailable: true };
  }
  requireSuccess(consents);
  return {
    connection: local,
    pending: z.array(zPendingConsent).parse(consents.data),
    pendingUnavailable: false,
  };
}

export async function startGitHub(path: GitHubPath, action: GitHubConsentFlow) {
  const current = await revisions({ path, query: { action } });
  requireSuccess(current);
  const revision = zRevisions.parse(current.data);
  const started = await begin({ path, body: { action, ...revision } });
  requireSuccess(started);
  return zAuthorizationStart.parse(started.data);
}

export async function confirmGitHub(path: GitHubPath, pending_id: string, body: ConfirmCandidate) {
  const result = await confirm({ path: { ...path, pending_id }, body });
  requireSuccess(result);
}

export async function discardGitHub(path: GitHubPath, pending_id: string) {
  const result = await cancel({ path: { ...path, pending_id } });
  requireSuccess(result);
}

export async function disconnectGitHub(
  path: GitHubPath,
  revision: string,
  target: GitHubDisconnectTarget,
) {
  const result =
    target === "repository"
      ? await disconnect({ path, body: { revision } })
      : await revoke({ path, body: { revision } });
  requireSuccess(result);
}
