import { createFileRoute } from "@tanstack/react-router";
import { IdentityLoadError } from "@/features/identity/components/controls";
import { loadWorkspacePage } from "@/features/products/lib/workspace-page";
import { WorkspacePage } from "@/features/products/components/WorkspacePage";

function TreeRoute() {
  const { productId } = Route.useParams();
  return <WorkspacePage key={productId} result={Route.useLoaderData()} />;
}

function productView(value: unknown) {
  return value === "inbox" ||
    value === "settings" ||
    value === "backlog" ||
    value === "releases" ||
    value === "sprint"
    ? value
    : undefined;
}

export const Route = createFileRoute("/workspaces/$workspaceId_/products/$productId")({
  validateSearch: (
    search,
  ): {
    create?: "epic" | "release" | "feature" | "pbi" | "task";
    view?: "inbox" | "settings" | "backlog" | "sprint" | "releases";
    sprint?: string;
    board?: boolean;
    planning?: boolean;
  } => ({
    create:
      search.create === "epic" ||
      search.create === "feature" ||
      search.create === "pbi" ||
      search.create === "release" ||
      search.create === "task"
        ? search.create
        : undefined,
    board: typeof search.board === "boolean" ? search.board : undefined,
    planning: search.planning === true || undefined,
    view: productView(search.view),
    sprint: typeof search.sprint === "string" ? search.sprint : undefined,
  }),
  // Allow three sequential access checks to finish on a warm return before replacing the page.
  pendingMs: 350,
  loader: {
    handler: ({ params, context, abortController }) =>
      loadWorkspacePage(
        params.workspaceId,
        { productId: params.productId },
        abortController.signal,
        context.queryClient,
      ),
    // Never paint a cached workspace or tree while membership is being rechecked.
    staleReloadMode: "blocking",
  },
  component: TreeRoute,
  errorComponent: IdentityLoadError,
});
