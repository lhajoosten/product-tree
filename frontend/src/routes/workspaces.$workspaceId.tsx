import { Link, createFileRoute } from "@tanstack/react-router";

import { PageHeading } from "../PageHeading";
import { ApiRequestError } from "../api/failure";
import { getSession, listMembers, readWorkspace } from "../api/identity";
import { SignIn } from "../identity/SignIn";
import { Workspace } from "../identity/Workspace";
import { IdentityLoadError, RequestReference, linkClass } from "../identity/controls";
import { IdentityRecovery } from "../identity/recovery";

async function loadWorkspace(id: string, signal: AbortSignal) {
  const workspace = await readWorkspace(id, signal);
  if (workspace.role !== "owner") return { workspace, members: [] };

  try {
    return { workspace, members: await listMembers(id, signal) };
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.code !== "permission_denied") throw error;
    // Membership can change between the workspace read and the Owner-only member list.
    const current = await readWorkspace(id, signal);
    if (current.role === "owner") throw error;
    return { workspace: current, members: [] };
  }
}

function WorkspacePage() {
  const result = Route.useLoaderData();
  const { workspaceId } = Route.useParams();
  if (result.kind === "unavailable") {
    return (
      <div className="space-y-3">
        <PageHeading>Workspace unavailable</PageHeading>
        <Link to="/" className={linkClass}>
          Return home
        </Link>
        <RequestReference requestId={result.requestId} />
      </div>
    );
  }
  return (
    <IdentityRecovery
      key={workspaceId}
      accountId={result.kind === "ready" ? result.accountId : null}
    >
      {result.kind === "ready" ? <Workspace {...result.data} /> : <SignIn heading="Workspace" />}
    </IdentityRecovery>
  );
}

export const Route = createFileRoute("/workspaces/$workspaceId")({
  loader: async ({ params, abortController: { signal } }) => {
    try {
      const session = await getSession(signal);
      if (session === null) return { kind: "signed-out" } as const;
      const data = await loadWorkspace(params.workspaceId, signal);
      return { kind: "ready", accountId: session.account.id, data } as const;
    } catch (error) {
      if (!(error instanceof ApiRequestError)) throw error;
      if (error.code === "authentication_required") return { kind: "signed-out" } as const;
      if (error.code === "workspace_resource_not_found") {
        return { kind: "unavailable", requestId: error.requestId } as const;
      }
      throw error;
    }
  },
  component: WorkspacePage,
  errorComponent: IdentityLoadError,
});
