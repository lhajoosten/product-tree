import { useRouteQuery } from "../../../core/query/query";
import { productsQuery } from "../lib/product-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Chevron } from "../../../core/components/Dropdown";
import { PageHeading } from "../../../core/components/PageHeading";
import type { ProductSummary, WorkspaceSummary } from "../../../api/generated/types.gen";
import { AccessFeedback, RequestReference } from "../../identity/components/controls";
import { useIdentityDraft } from "../../identity/hooks/use-identity-draft";
import { useIdentityRecovery } from "../../identity/hooks/use-identity-recovery";
import { ProductRoles } from "./ProductRoles";
import { CreateProduct, productButtonClass } from "./CreateProduct";

function ProductIcon() {
  return (
    <svg
      className="size-5 shrink-0 text-[#18654e]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinejoin="round"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5" />
    </svg>
  );
}

function EmptyState({
  viewer = false,
  children,
}: {
  viewer?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center border-t border-[#d7e4dc] pt-20 text-center">
      <span className="mb-5 grid size-11 place-items-center rounded-xl bg-[#e2f3eb]">
        <ProductIcon />
      </span>
      <h2 className="text-[22px] leading-tight font-semibold tracking-tight">No products yet</h2>
      <p className="mt-2 mb-6 text-[15px] text-slate-600">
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
    <ul className="divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]">
      {products.map((product) => (
        <li key={product.id}>
          <Link
            to="/workspaces/$workspaceId/products/$productId"
            params={{ workspaceId: workspace.id, productId: product.id }}
            className="flex min-h-[60px] items-center gap-3 py-3 text-[15px] font-medium hover:bg-emerald-50"
          >
            <ProductIcon />
            <span className="wrap-anywhere">{product.name}</span>
            <span aria-hidden="true" className="ml-auto">
              <Chevron direction="right" />
            </span>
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
      ))}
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
          <p className="-mt-2 mb-6 flex items-start gap-2 text-sm text-slate-600">
            <svg
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <path d="M1 12Q12 -5 23 12Q12 29 1 12Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            You can open products and read their trees.
          </p>
        )}
        <AccessFeedback />
      </>
    );
  return (
    <div className="mb-6 space-y-2 rounded-lg bg-[#f0f5f0] p-4 text-sm">
      <p role="alert" className="flex items-start gap-2">
        <svg
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M5 10h14v12H5zM8 10V6a4 4 0 0 1 8 0v4M12 15v3" />
        </svg>
        <span>
          Your access changed. You can still {viewer ? "read products" : "create and edit products"}
          , but only Owners can invite people.
        </span>
      </p>
      <RequestReference requestId={recovery?.state.accessFeedback?.requestId} />
    </div>
  );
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
  const [dialog, setDialog] = useState<"new" | "restored" | null>(
    draft.value || preset.value !== "mountains" ? "restored" : null,
  );
  const items = useRouteQuery(productsQuery(accountId, workspace.id));
  const empty = items.length === 0;
  useEffect(() => {
    if (viewer && draft.value) draft.clear();
    if (viewer && preset.value !== "mountains") preset.clear();
  }, [viewer, draft, preset]);
  const create = !viewer && (
    <button
      type="button"
      ref={trigger}
      className={productButtonClass}
      onClick={() => setDialog("new")}
    >
      <span aria-hidden="true">＋</span>
      {empty ? "Create product" : "New product"}
    </button>
  );
  return (
    <section className="product-page">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <PageHeading focus>Products</PageHeading>
        {!empty && create}
      </div>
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
            trigger.current?.focus();
          }}
        />
      )}
    </section>
  );
}
