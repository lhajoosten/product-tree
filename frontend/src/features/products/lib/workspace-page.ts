import type { QueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "@/api/failure";
import { membersQuery, workspaceQuery } from "@/features/identity/lib/workspace-query";
import { freshSession } from "@/features/identity/lib/session-query";
import { productsQuery, productQuery } from "./product-query";
import type { WorkspaceSummary } from "@/api/generated/types.gen";
import { treeQuery } from "./tree-query";

// Only account-scoped snapshots can be reused, after the current access checks.
const snapshotFreshness = 15_000;

type View = "products" | "members" | "settings" | "admin" | { productId: string };

async function loadMembers(
  workspace: WorkspaceSummary,
  signal: AbortSignal,
  account: string,
  client: QueryClient,
) {
  try {
    await membersQuery(account, workspace.id).load(client, signal);
    return { kind: "members", workspace } as const;
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.code !== "permission_denied") throw error;
    // The Owner may have been downgraded after the workspace read.
    const current = await workspaceQuery(account, workspace.id).load(client, signal);
    if (current.role === "owner") throw error;
    return { kind: "downgraded", workspace: current } as const;
  }
}

export async function loadContent(
  id: string,
  view: View,
  signal: AbortSignal,
  accountId: string,
  client: QueryClient,
) {
  let workspace = await workspaceQuery(accountId, id).load(client, signal);
  if (typeof view === "object") {
    await productQuery(accountId, id, view.productId).load(client, signal);
    await treeQuery(accountId, id, view.productId).load(client, signal, snapshotFreshness);
    return { kind: "tree", workspace, productId: view.productId } as const;
  }

  if ((view === "members" || view === "admin") && workspace.role === "owner") {
    const result = await loadMembers(workspace, signal, accountId, client);
    if (result.kind === "members") return result;
    workspace = result.workspace;
  }
  if ((view === "settings" || view === "admin") && workspace.role !== "viewer")
    return { kind: "settings", workspace } as const;
  await productsQuery(accountId, id).load(client, signal, snapshotFreshness);
  return { kind: "products", workspace } as const;
}

export async function loadWorkspacePage(
  id: string,
  view: View,
  signal: AbortSignal,
  client: QueryClient,
) {
  try {
    const session = await freshSession(client, signal);
    if (session === null) return { kind: "signed-out" } as const;
    const data = await loadContent(id, view, signal, session.account.id, client);
    return { kind: "ready", session, data } as const;
  } catch (error) {
    if (!(error instanceof ApiRequestError)) throw error;
    if (error.code === "authentication_required") return { kind: "signed-out" } as const;
    if (error.code === "workspace_resource_not_found" || error.code === "validation_error") {
      return { kind: "unavailable", requestId: error.requestId } as const;
    }
    throw error;
  }
}
