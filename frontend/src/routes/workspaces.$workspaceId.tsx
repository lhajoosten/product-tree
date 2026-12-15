import { createFileRoute } from "@tanstack/react-router";
import { IdentityLoadError } from "../identity/controls";
import { loadWorkspacePage, WorkspacePage } from "../products/WorkspacePage";

function WorkspaceRoute() {
  const { workspaceId } = Route.useParams();
  const { admin } = Route.useSearch();
  return (
    <WorkspacePage key={workspaceId + (admin ? "-admin" : "")} result={Route.useLoaderData()} />
  );
}

export const Route = createFileRoute("/workspaces/$workspaceId")({
  validateSearch: (search): { admin?: boolean } => (search.admin === true ? { admin: true } : {}),
  loaderDeps: ({ search }) => ({ admin: search.admin }),
  loader: {
    handler: ({ params, deps, abortController }) =>
      loadWorkspacePage(
        params.workspaceId,
        deps.admin ? "admin" : "products",
        abortController.signal,
      ),
    // Never paint a cached workspace or tree while membership is being rechecked.
    staleReloadMode: "blocking",
  },
  component: WorkspaceRoute,
  errorComponent: IdentityLoadError,
});
