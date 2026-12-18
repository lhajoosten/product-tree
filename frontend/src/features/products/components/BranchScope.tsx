import { Link } from "@tanstack/react-router";
import type { Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import type { Branch } from "../lib/hierarchy";
import { ListOrdered } from "@/core/icons";

export type BranchProps = {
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
}: Pick<BranchProps, "workspace" | "product" | "current">) {
  return (
    <Link
      to="/workspaces/$workspaceId/products/$productId"
      params={{ workspaceId: workspace.id, productId: product.id }}
      search={({ sprint, board, planning }) => ({ view: "backlog", sprint, board, planning })}
      hash={current.key}
      className="inline-flex min-h-10 items-center gap-2 rounded-md text-sm font-medium text-link hover:underline"
    >
      <ListOrdered size={16} aria-hidden="true" />
      View backlog
    </Link>
  );
}
