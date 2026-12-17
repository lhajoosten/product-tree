import { WorkspaceRecovery } from "./Recovery";
import { firstEntry, savedEntry, resumeLabel } from "@/features/products/lib/product-entry";
import { Box, ChevronRight, Eye, Lock, Glyph } from "@/core/icons";
import { useProductSnapshot } from "@/features/products/hooks/use-product-snapshot";
import { productsQuery } from "@/features/products/lib/product-query";
import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { PageHeading } from "@/core/components/PageHeading";
import type { ProductSummary, WorkspaceSummary } from "@/api/generated/types.gen";
import { AccessFeedback, RequestReference } from "@/features/identity/components/controls";
import { useIdentityDraft } from "@/features/identity/hooks/use-identity-draft";
import { useIdentityRecovery } from "@/features/identity/hooks/use-identity-recovery";
import { ProductRoles } from "./ProductRoles";
import { CreateProduct, productButton } from "./CreateProduct";

function ProductIcon() {
  return <Box aria-hidden="true" className="size-5 shrink-0 text-link" strokeWidth="1.6" />;
}

function EmptyState({
  viewer = false,
  children,
}: {
  viewer?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-divider bg-inset px-5 py-16 text-center">
      <span className="mb-5 grid size-11 place-items-center rounded-xl bg-badge">
        <ProductIcon />
      </span>
      <h2 className="text-[22px] leading-tight font-semibold tracking-tight">No products yet</h2>
      <p className="mt-2 mb-6 text-[15px] text-muted">
        {viewer
          ? "You have read-only access. Products will appear here when the team creates them."
          : "Create a product to start its tree."}
      </p>
      {children}
    </div>
  );
}

function ProductList({
  accountId,
  products,
  workspace,
}: {
  accountId: string;
  products: ProductSummary[];
  workspace: WorkspaceSummary;
}) {
  return (
    <ul className="divide-y divide-divider border-y border-divider">
      {products.map((product) => {
        const saved = savedEntry(accountId, product.id);
        return (
          <li key={product.id} className="flex items-center gap-1 py-2">
            <Link
              to="/workspaces/$workspaceId/products/$productId"
              {...(saved ?? firstEntry)}
              params={{ workspaceId: workspace.id, productId: product.id }}
              aria-label={product.name}
              aria-description={saved ? "Resume " + resumeLabel(saved) : undefined}
              className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 hover:bg-hover"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-badge text-link [&>svg]:size-5">
                <Glyph icon={product.icon ?? "box"} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span className="font-semibold wrap-anywhere">{product.name}</span>
                {saved && (
                  <span className="shrink-0 text-sm font-medium text-link">
                    Resume {resumeLabel(saved)}
                  </span>
                )}
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
            </Link>
            {workspace.role !== "viewer" && (
              <ProductRoles
                accountId={accountId}
                key={workspace.role}
                product={product}
                workspace={workspace}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ProductAccess({
  viewer,
  empty,
  invitationDenied,
}: {
  viewer: boolean;
  empty: boolean;
  invitationDenied: boolean;
}) {
  const recovery = useIdentityRecovery();
  if (!invitationDenied)
    return (
      <>
        {viewer && !empty && (
          <p className="-mt-2 mb-6 flex items-start gap-2 text-sm text-muted">
            <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth="1.6" />
            You can open products and read their trees.
          </p>
        )}
        <AccessFeedback />
      </>
    );
  return (
    <div className="mb-6 space-y-2 rounded-lg bg-subtle p-4 text-sm">
      <p role="alert" className="flex items-start gap-2">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth="1.7" />
        <span>
          Your access changed. You can still {viewer ? "read products" : "create and edit products"}
          , but only Owners can invite people.
        </span>
      </p>
      <RequestReference requestId={recovery?.state.accessFeedback?.requestId} />
    </div>
  );
}

function initialProductDialog(name: string, background: string, creating: boolean) {
  if (name || background !== "mountains") return "restored";
  return creating ? "new" : null;
}

export function ProductHome({
  accountId,
  invitationDenied,
  workspace,
}: {
  workspace: WorkspaceSummary;
  accountId: string;
  invitationDenied: boolean;
}) {
  const viewer = workspace.role === "viewer";
  const draft = useIdentityDraft("product-name");
  const preset = useIdentityDraft("product-background", "mountains");
  const trigger = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const creating = useRouterState({ select: (state) => state.location.hash === "new-product" });
  const [dialog, setDialog] = useState<"new" | "restored" | null>(
    initialProductDialog(draft.value, preset.value, creating),
  );
  const items = useProductSnapshot(productsQuery(accountId, workspace.id));
  const empty = items.length === 0;
  useEffect(() => {
    if (viewer && draft.value) draft.clear();
    if (viewer && preset.value !== "mountains") preset.clear();
  }, [viewer, draft, preset]);
  const create = !viewer && (
    <button
      type="button"
      ref={trigger}
      className={productButton()}
      onClick={() => setDialog("new")}
    >
      <span aria-hidden="true">＋</span>
      {empty ? "Create product" : "New product"}
    </button>
  );
  return (
    <section data-view="products">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <PageHeading focus>Products</PageHeading>
        {!viewer && (
          <div className="flex flex-wrap gap-2">
            <WorkspaceRecovery accountId={accountId} workspaceId={workspace.id} />
            {!empty && create}
          </div>
        )}
      </div>
      {!empty && (
        <p className="mb-4 text-sm text-muted wrap-anywhere">
          {workspace.name} · {items.length} {items.length === 1 ? "product" : "products"}
        </p>
      )}
      <ProductAccess viewer={viewer} empty={empty} invitationDenied={invitationDenied} />
      {empty ? (
        <EmptyState viewer={viewer}>{create}</EmptyState>
      ) : (
        <ProductList accountId={accountId} products={items} workspace={workspace} />
      )}
      {!viewer && dialog && (
        <CreateProduct
          workspace={workspace}
          restored={dialog === "restored"}
          accountId={accountId}
          onDismiss={() => {
            draft.clear();
            preset.clear();
            setDialog(null);
            if (creating) void navigate({ hash: "", replace: true, resetScroll: false });
            trigger.current?.focus();
          }}
        />
      )}
    </section>
  );
}
