import { useContext } from "react";
import { Link } from "@tanstack/react-router";
import type { Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { Glyph, ListOrdered } from "@/core/icons";
import { Creation } from "../lib/creation";
import type { Branch } from "../lib/hierarchy";
import { useListOrigin } from "../hooks/use-list-origin";
import { useBranchShortcut } from "../hooks/use-branch-shortcut";
import { useRestoreRow } from "../hooks/use-restore-row";
import { BranchActions } from "./ItemActions";
import { Descriptions } from "./Descriptions";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  product: Item;
  tree: TreeSnapshot;
  current: Branch;
  select: (key: string) => void;
};
export function ScopeLink({
  workspace,
  product,
  current,
}: Pick<Props, "workspace" | "product" | "current">) {
  return (
    <Link
      to="/workspaces/$workspaceId/products/$productId"
      params={{ workspaceId: workspace.id, productId: product.id }}
      search={{ view: "backlog" }}
      hash={current.key}
      className="inline-flex min-h-10 items-center gap-2 rounded-md text-sm font-medium text-link hover:underline"
    >
      <ListOrdered size={16} aria-hidden="true" />
      View backlog
    </Link>
  );
}

export function EpicPage(props: Props) {
  const { tree, current, workspace, select, product } = props;
  const { open } = useContext(Creation);
  const { remember } = useListOrigin();
  const list = useRestoreRow();
  const editable = workspace.role !== "viewer";
  useBranchShortcut("feature", current.key, editable);
  const capability = new Map(tree.features.map((f) => [f.id, f.capability]));
  const active = new Set(
    tree.pbis.filter((p) => p.stage !== "done" && p.stage !== "cancelled").map((p) => p.id),
  );
  return (
    <div className="max-w-3xl">
      <Descriptions {...props} />
      <section aria-label="Contributing features" className="mt-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Contributing features</h2>
          <ScopeLink {...props} />
        </div>
        <div ref={list} className="divide-y divide-divider">
          {current.children.map((feature) => (
            <div key={feature.id} className="flex items-center gap-2 py-1">
              <button
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 text-left text-sm hover:bg-hover"
                data-row-id={feature.id}
                onClick={(event) => {
                  remember(
                    feature.id,
                    event.currentTarget.closest("[data-product-content]")?.scrollTop ?? 0,
                  );
                  select(feature.key);
                }}
              >
                <Glyph icon="feature" />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <strong>{feature.name}</strong>
                  <span className="block text-muted">
                    {capability.get(feature.id) || "No capability defined yet."}
                  </span>
                </span>
                <span className="shrink-0 text-muted">
                  {feature.children.filter((p) => active.has(p.id)).length} open
                </span>
              </button>
              <BranchActions item={feature} create={editable ? open : undefined} />
            </div>
          ))}
          {!current.children.length && (
            <p className="py-3 text-sm text-muted">
              {current.release ? "No features in this release." : "No features yet."}
            </p>
          )}
        </div>
        {current.release && editable && (
          <Link
            className="text-sm text-link hover:underline"
            to="/workspaces/$workspaceId/products/$productId"
            params={{ workspaceId: workspace.id, productId: product.id }}
            search={{ view: "releases" }}
            hash={current.key}
          >
            Manage release scope
          </Link>
        )}
      </section>
    </div>
  );
}
