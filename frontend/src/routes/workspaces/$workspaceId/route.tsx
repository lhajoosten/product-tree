import { createFileRoute } from "@tanstack/react-router";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { loadWorkspacePage } from "@/features/products/lib/workspace-page";
import { WorkspacePage } from "@/features/products/components/WorkspacePage";

function WorkspaceRoute() {
  const { workspaceId } = Route.useParams();
  const { view } = Route.useLoaderDeps();
  return <WorkspacePage key={workspaceId + view} result={Route.useLoaderData()} />;
}

export const Route = createFileRoute("/workspaces/$workspaceId")({
  validateSearch: (search): { tab?: "members" | "settings"; admin?: boolean } => {
    if (search.tab === "members" || search.tab === "settings") return { tab: search.tab };
    return search.admin === true ? { admin: true } : {};
  },
  loaderDeps: ({ search }) =>
    ({ view: search.tab ?? (search.admin ? "admin" : "products") }) as const,
  // Allow the session and membership checks to complete on a warm return.
  pendingMs: 250,
  loader: {
    handler: ({ params, context, deps, abortController }) =>
      loadWorkspacePage(params.workspaceId, deps.view, abortController.signal, context.queryClient),
    // Never paint a cached workspace or tree while membership is being rechecked.
    staleReloadMode: "blocking",
  },
  component: WorkspaceRoute,
  errorComponent: IdentityLoadError,
});
