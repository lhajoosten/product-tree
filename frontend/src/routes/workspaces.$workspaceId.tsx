import { createFileRoute, notFound } from "@tanstack/react-router";

import { IdentityRequestError, listMembers, readWorkspace } from "../api/identity";
import { SignIn } from "../identity/SignIn";
import { Workspace } from "../identity/Workspace";
import { IdentityLoadError } from "../identity/controls";

function WorkspacePage() {
  const result = Route.useLoaderData();
  return result ? <Workspace {...result} /> : <SignIn heading="Workspace" />;
}

export const Route = createFileRoute("/workspaces/$workspaceId")({
  loader: async ({ params, abortController }) => {
    try {
      const workspace = await readWorkspace(params.workspaceId, abortController.signal);
      const members =
        workspace.role === "owner" ? await listMembers(workspace.id, abortController.signal) : [];
      return { workspace, members };
    } catch (error) {
      if (error instanceof IdentityRequestError) {
        if (error.status === 401) return null;
        if (error.status === 404) throw notFound();
      }
      throw error;
    }
  },
  component: WorkspacePage,
  errorComponent: IdentityLoadError,
});
