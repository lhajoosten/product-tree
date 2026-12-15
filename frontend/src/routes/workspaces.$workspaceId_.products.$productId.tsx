import { createFileRoute } from "@tanstack/react-router";
import { IdentityLoadError } from "../identity/controls";
import { loadWorkspacePage, WorkspacePage } from "../products/WorkspacePage";

function TreeRoute() {
  const { productId } = Route.useParams();
  return <WorkspacePage key={productId} result={Route.useLoaderData()} />;
}

export const Route = createFileRoute("/workspaces/$workspaceId_/products/$productId")({
  loader: {
    handler: ({ params, abortController }) =>
      loadWorkspacePage(
        params.workspaceId,
        { productId: params.productId },
        abortController.signal,
      ),
    // Never paint a cached workspace or tree while membership is being rechecked.
    staleReloadMode: "blocking",
  },
  component: TreeRoute,
  errorComponent: IdentityLoadError,
});
