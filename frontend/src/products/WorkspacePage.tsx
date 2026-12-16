import type { QueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Page } from "../App";
import { PageHeading } from "../PageHeading";
import { ApiRequestError } from "../api/failure";
import { membersQuery, workspaceQuery } from "../identity/workspaceQuery";
import { freshSession } from "../identity/sessionQuery";
import { productsQuery, productQuery } from "./productQuery";
import type { WorkspaceSummary } from "../api/generated/types.gen";
import { AccountLayout } from "../identity/AccountLayout";
import { SignIn } from "../identity/SignIn";
import { Navigation } from "../identity/Navigation";
import { MemberManagement, WorkspaceSettings } from "../identity/Workspace";
import { RequestReference } from "../identity/controls";
import { IdentityRecovery, useIdentityRecovery } from "../identity/recovery";
import { ProductTree } from "./ProductTree";
import { treeQuery } from "./treeQuery";
import { ProductHome } from "./ProductHome";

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

async function loadContent(
  id: string,
  view: View,
  signal: AbortSignal,
  accountId: string,
  client: QueryClient,
) {
  let workspace = await workspaceQuery(accountId, id).load(client, signal);
  if (typeof view === "object") {
    await productQuery(accountId, id, view.productId).load(client, signal);
    await treeQuery(accountId, id, view.productId).load(client, signal);
    return { kind: "tree", workspace, productId: view.productId } as const;
  }

  if ((view === "members" || view === "admin") && workspace.role === "owner") {
    const result = await loadMembers(workspace, signal, accountId, client);
    if (result.kind === "members") return result;
    workspace = result.workspace;
  }
  if ((view === "settings" || view === "admin") && workspace.role !== "viewer")
    return { kind: "settings", workspace } as const;
  await productsQuery(accountId, id).load(client, signal);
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

function Content({
  data,
  accountId,
}: {
  accountId: string;
  data: Awaited<ReturnType<typeof loadContent>>;
}) {
  // Keep the reason for an access change across the Members → Products transition.
  // The actual invitation exists only inside the mounted Owner dialog.
  const recovery = useIdentityRecovery();
  const [inviting, setInviting] = useState(Boolean(recovery?.state.fields["invitation-role"]));
  switch (data.kind) {
    case "members":
      return (
        <MemberManagement
          inviting={inviting}
          setInviting={setInviting}
          accountId={accountId}
          workspace={data.workspace}
        />
      );
    case "settings":
      return <WorkspaceSettings accountId={accountId} workspace={data.workspace} />;
    case "products":
      return <ProductHome accountId={accountId} {...data} invitationDenied={inviting} />;
    case "tree":
      return <ProductTree accountId={accountId} {...data} />;
  }
}

export function WorkspacePage({
  result,
}: {
  result: Awaited<ReturnType<typeof loadWorkspacePage>>;
}) {
  if (result.kind === "unavailable") {
    return (
      <Page>
        <AccountLayout illustrated={false}>
          <div className="space-y-5">
            <span
              aria-hidden="true"
              className="grid size-11 place-items-center rounded-full bg-[#e2f3eb] text-[#075e48]"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <path d="M5 10h14v12H5zM8 10V6a4 4 0 0 1 8 0v4M12 15v3" />
              </svg>
            </span>
            <PageHeading focus>Workspace unavailable</PageHeading>
            <p className="text-[15px] text-slate-600">
              Check the link or ask the person who shared it to confirm your access.
            </p>
            <Link
              to="/"
              className="block rounded-lg bg-[#075e48] p-3 text-center text-sm font-semibold text-white hover:bg-[#064c3b]"
            >
              ← Back to workspaces
            </Link>
            <RequestReference requestId={result.requestId} />
          </div>
        </AccountLayout>
      </Page>
    );
  }
  return (
    <IdentityRecovery accountId={result.kind === "ready" ? result.session.account.id : null}>
      {result.kind === "ready" ? (
        <Page
          key={result.session.account.id}
          header={
            <Navigation
              session={result.session}
              selection={{
                workspace: result.data.workspace,
                active: result.data.kind === "tree" ? "products" : result.data.kind,
              }}
            />
          }
        >
          <div className={result.data.kind === "tree" ? "tree-layout" : "workspace-page"}>
            <Content accountId={result.session.account.id} data={result.data} />
          </div>
        </Page>
      ) : (
        <Page>
          <SignIn />
        </Page>
      )}
    </IdentityRecovery>
  );
}
