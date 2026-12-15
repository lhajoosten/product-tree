import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { PageHeading } from "../PageHeading";
import type { ProductSummary, WorkspaceSummary } from "../api/generated/types.gen";
import { AccessFeedback, RequestReference, secondaryClass } from "../identity/controls";
import { useIdentityDraft, useIdentityRecovery } from "../identity/recovery";
import { CreateProduct, productButtonClass } from "./CreateProduct";

function ProductIcon({ tree = false }: { tree?: boolean }) {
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
      <path
        d={
          tree
            ? "M8 3h8v5H8zM2 16h7v5H2zm13 0h7v5h-7zM12 8v4m-7 4v-4h14v4"
            : "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5"
        }
      />
    </svg>
  );
}

function EmptyState({
  tree = false,
  viewer = false,
  children,
}: {
  tree?: boolean;
  viewer?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center border-t border-[#d7e4dc] pt-20 text-center">
      <span className="mb-5 grid size-11 place-items-center rounded-xl bg-[#e2f3eb]">
        <ProductIcon tree={tree} />
      </span>
      <h2 className="text-[22px] leading-tight font-semibold tracking-tight">
        {tree ? "This product has no releases yet" : "No products yet"}
      </h2>
      <p className="mt-2 mb-6 text-[15px] text-slate-600">
        {tree
          ? "New work will appear in the product tree."
          : viewer
            ? "You have read-only access. Products will appear here when the team creates them."
            : "Create a product to start its tree."}
      </p>
      {children}
    </div>
  );
}

function ProductList({
  products,
  workspaceId,
}: {
  products: ProductSummary[];
  workspaceId: string;
}) {
  return (
    <ul className="divide-y divide-[#d7e4dc] border-y border-[#d7e4dc]">
      {products.map((product) => (
        <li key={product.id}>
          <Link
            to="/workspaces/$workspaceId/products/$productId"
            params={{ workspaceId, productId: product.id }}
            className="flex min-h-[60px] items-center gap-3 py-3 text-[15px] font-medium hover:bg-emerald-50"
          >
            <ProductIcon />
            <span className="wrap-anywhere">{product.name}</span>
            <span aria-hidden="true" className="ml-auto pr-1 text-xl text-[#517761]">
              ›
            </span>
          </Link>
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
  invitationDenied,
  workspace,
  products,
}: {
  workspace: WorkspaceSummary;
  products: ProductSummary[];
  invitationDenied: boolean;
}) {
  const viewer = workspace.role === "viewer";
  const draft = useIdentityDraft("product-name");
  const trigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"new" | "restored" | null>(draft.value ? "restored" : null);
  const [refreshed, setRefreshed] = useState<{
    source: ProductSummary[];
    items: ProductSummary[];
  }>();
  const items = refreshed?.source === products ? refreshed.items : products;
  const empty = items.length === 0;
  useEffect(() => {
    if (viewer && draft.value) draft.clear();
  }, [viewer, draft]);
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
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <PageHeading focus>Products</PageHeading>
        {!empty && create}
      </div>
      <ProductAccess viewer={viewer} empty={empty} invitationDenied={invitationDenied} />
      {empty ? (
        <EmptyState viewer={viewer}>{create}</EmptyState>
      ) : (
        <ProductList products={items} workspaceId={workspace.id} />
      )}
      {!viewer && dialog && (
        <CreateProduct
          workspace={workspace}
          restored={dialog === "restored"}
          onRefresh={(updated) => setRefreshed({ source: products, items: updated })}
          onDismiss={() => {
            draft.clear();
            setDialog(null);
            trigger.current?.focus();
          }}
        />
      )}
    </section>
  );
}

export function ProductTree({
  workspace,
  product,
}: {
  workspace: WorkspaceSummary;
  product: ProductSummary;
}) {
  const params = { workspaceId: workspace.id };
  return (
    <section className="product-page">
      <Link
        to="/workspaces/$workspaceId"
        params={params}
        className="mb-5 inline-block text-sm font-medium text-teal-900 hover:underline"
      >
        ← All products
      </Link>
      <PageHeading focus>{product.name}</PageHeading>
      <div className="mt-7">
        <EmptyState tree>
          <Link to="/workspaces/$workspaceId" params={params} className={secondaryClass}>
            ← Back to products
          </Link>
        </EmptyState>
      </div>
    </section>
  );
}
