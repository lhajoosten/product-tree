import { Link } from "@tanstack/react-router";

import { PageHeading } from "../PageHeading";
import { ApiRequestError } from "../api/failure";
import { getSession, listMembers, readWorkspace } from "../api/identity";
import { listProducts, readProduct } from "../api/products";
import { SignIn } from "../identity/SignIn";
import { Workspace } from "../identity/Workspace";
import { RequestReference, linkClass } from "../identity/controls";
import { IdentityRecovery } from "../identity/recovery";
import { ProductHome, ProductTree } from "./ProductHome";

async function loadAdministration(id: string, signal: AbortSignal) {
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

type View = "products" | "admin" | { productId: string };

async function loadContent(id: string, view: View, signal: AbortSignal) {
  if (view === "admin")
    return { kind: "admin", ...(await loadAdministration(id, signal)) } as const;
  const workspace = await readWorkspace(id, signal);
  if (view === "products")
    return { kind: "products", workspace, products: await listProducts(id, signal) } as const;
  return {
    kind: "tree",
    workspace,
    product: await readProduct(id, view.productId, signal),
  } as const;
}

export async function loadWorkspacePage(id: string, view: View, signal: AbortSignal) {
  try {
    const session = await getSession(signal);
    if (session === null) return { kind: "signed-out" } as const;
    const data = await loadContent(id, view, signal);
    return { kind: "ready", accountId: session.account.id, data } as const;
  } catch (error) {
    if (!(error instanceof ApiRequestError)) throw error;
    if (error.code === "authentication_required") return { kind: "signed-out" } as const;
    if (error.code === "workspace_resource_not_found" || error.code === "validation_error") {
      return { kind: "unavailable", requestId: error.requestId } as const;
    }
    throw error;
  }
}

function Content({ data }: { data: Awaited<ReturnType<typeof loadContent>> }) {
  switch (data.kind) {
    case "admin":
      return (
        <div className="space-y-5">
          <Link
            to="/workspaces/$workspaceId"
            params={{ workspaceId: data.workspace.id }}
            className={linkClass}
          >
            ← All products
          </Link>
          <Workspace {...data} />
        </div>
      );
    case "products":
      return <ProductHome {...data} />;
    case "tree":
      return <ProductTree {...data} />;
  }
}

export function WorkspacePage({
  result,
}: {
  result: Awaited<ReturnType<typeof loadWorkspacePage>>;
}) {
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
    <IdentityRecovery accountId={result.kind === "ready" ? result.accountId : null}>
      {result.kind === "ready" ? <Content key={result.accountId} data={result.data} /> : <SignIn />}
    </IdentityRecovery>
  );
}
