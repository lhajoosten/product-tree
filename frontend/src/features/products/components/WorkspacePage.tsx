import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Page } from "../../../core/components/App";
import { PageHeading } from "../../../core/components/PageHeading";
import { AccountLayout } from "../../identity/components/AccountLayout";
import { SignIn } from "../../identity/components/SignIn";
import { Navigation } from "../../identity/components/Navigation";
import { MemberManagement, WorkspaceSettings } from "../../identity/components/Workspace";
import { RequestReference } from "../../identity/components/controls";
import { IdentityRecovery } from "../../identity/components/IdentityRecovery";
import { useIdentityRecovery } from "../../identity/hooks/use-identity-recovery";
import { ProductTree } from "./ProductTree";
import { ProductHome } from "./ProductHome";
import { loadContent, loadWorkspacePage } from "../lib/workspace-page";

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
          layout={result.data.kind === "tree" ? "full" : "standard"}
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
          <div className={result.data.kind === "tree" ? "h-full" : "workspace-page"}>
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
