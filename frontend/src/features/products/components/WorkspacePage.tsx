import { tv } from "tailwind-variants";
import { Lock } from "@/core/icons";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Page } from "@/core/components/App";
import { PageHeading } from "@/core/components/PageHeading";
import { AccountLayout } from "@/features/identity/components/AccountLayout";
import { SignIn } from "@/features/identity/components/SignIn";
import { Navigation } from "@/features/identity/components/Navigation";
import { MemberManagement, WorkspaceSettings } from "@/features/identity/components/Workspace";
import { RequestReference } from "@/features/identity/components/controls";
import { IdentityRecovery } from "@/features/identity/components/IdentityRecovery";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";
import { ListContext } from "../lib/list-origin";
import { useListNavigation } from "../hooks/use-list-navigation";
import { CreationProvider } from "./CreationMenu";
import { ProductCommandPalette } from "./ProductCommandPalette";
import { ProductViews, CreateWorkMenu } from "./ProductViews";
import { ProductTree } from "./ProductTree";
import { ProductHome } from "./ProductHome";
import { loadContent, loadWorkspacePage } from "@/features/products/lib/workspace-page";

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
      // Product-local filters, named views and inspector selection expire on product change.
      return (
        <ProductTree
          key={data.workspace.id + "/" + data.productId}
          accountId={accountId}
          {...data}
        />
      );
  }
}

const workspace = tv({ variants: { tree: { true: "h-full", false: "" } } });
export function WorkspacePage({
  result,
}: {
  result: Awaited<ReturnType<typeof loadWorkspacePage>>;
}) {
  if (result.kind === "unavailable") {
    return (
      <Page layout="account" brandOnly>
        <AccountLayout illustrated={false}>
          <div className="space-y-5">
            <span
              aria-hidden="true"
              className="grid size-11 place-items-center rounded-full bg-badge text-selection-ink"
            >
              <Lock aria-hidden="true" size="20" strokeWidth="1.7" />
            </span>
            <PageHeading focus>Workspace unavailable</PageHeading>
            <p className="text-[15px] text-muted">
              Check the link or ask the person who shared it to confirm your access.
            </p>
            <Link
              to="/"
              className="block rounded-lg bg-brand p-3 text-center text-sm font-semibold text-on-action hover:bg-brand-hover"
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
        <WorkspaceContent result={result} />
      ) : (
        <Page layout="account" brandOnly>
          <SignIn />
        </Page>
      )}
    </IdentityRecovery>
  );
}

function ProductVisit({ children }: { children: ReactNode }) {
  const navigation = useListNavigation();
  return <ListContext value={navigation}>{children}</ListContext>;
}

function WorkspaceContent({
  result,
}: {
  result: Extract<Awaited<ReturnType<typeof loadWorkspacePage>>, { kind: "ready" }>;
}) {
  const isTree = result.data.kind === "tree";
  const canCreate = isTree && result.data.workspace.role !== "viewer";
  const page = (
    <Page
      layout={isTree ? "full" : "workspace"}
      header={
        <Navigation
          session={result.session}
          productViews={isTree ? <ProductViews /> : undefined}
          productAction={
            canCreate ? <CreateWorkMenu workspaceId={result.data.workspace.id} /> : undefined
          }
          productSearch={
            isTree ? (
              <ProductCommandPalette
                key={result.data.workspace.id + "/" + result.data.productId}
                accountId={result.session.account.id}
                workspaceId={result.data.workspace.id}
                productId={result.data.productId}
              />
            ) : undefined
          }
          selection={{
            workspace: result.data.workspace,
            active: result.data.kind === "tree" ? "products" : result.data.kind,
          }}
        />
      }
    >
      <div data-view="workspace" className={workspace({ tree: isTree })}>
        <Content accountId={result.session.account.id} data={result.data} />
      </div>
    </Page>
  );
  return (
    <CreationProvider
      key={result.session.account.id}
      productId={canCreate ? result.data.productId : undefined}
    >
      {isTree ? (
        <ProductVisit key={result.data.workspace.id + "/" + result.data.productId}>
          {page}
        </ProductVisit>
      ) : (
        page
      )}
    </CreationProvider>
  );
}
