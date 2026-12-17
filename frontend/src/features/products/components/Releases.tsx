import type { ReactNode } from "react";
import type { Draft, Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { PageHeading } from "@/core/components/PageHeading";
import { productBody } from "@/core/ui/product-layout";
import { AccessFeedback } from "@/features/identity/components/controls";
import { backlogItems, hierarchy, trail, type Branch } from "../lib/hierarchy";
import { ProgressBreakdown, type MeasureChoice } from "./ProgressBreakdown";
import { PbiList } from "./PbiList";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  product: Item;
  tree: TreeSnapshot;
  current: Branch;
  select: (key: string) => void;
  choice: MeasureChoice;
  editor: ReactNode;
};

function Distribution({ items, tree }: { items: Draft[]; tree: TreeSnapshot }) {
  const ids = new Set(items.map((item) => item.id));
  const counts = (tree.sprints ?? [])
    .map((plan) => ({ ...plan, count: plan.pbi_ids.filter((id) => ids.has(id)).length }))
    .filter((plan) => plan.count);
  const outside = items.length - counts.reduce((sum, plan) => sum + plan.count, 0);
  return (
    <ul aria-label="Sprint distribution" className="flex flex-wrap gap-3 text-sm text-muted">
      {counts.map((plan) => (
        <li key={plan.id}>
          {plan.name} · {plan.count}
        </li>
      ))}
      <li>No sprint · {outside}</li>
    </ul>
  );
}

function Choices({ current, tree, product, select }: Props) {
  const releases = hierarchy(product, tree, false).children;
  const suffix =
    current.kind === "product" || current.kind === "release" || current.kind === "unscheduled"
      ? ""
      : "/" + current.kind + "/" + current.id;
  return (
    <nav aria-label="Release scope" className="mt-4 flex flex-wrap gap-2">
      {releases.map((release) => {
        const key = release.key + suffix;
        const branch = trail(release, key).at(-1);
        return (
          <button
            key={key}
            disabled={!branch}
            aria-pressed={key === current.key}
            className="rounded-lg border border-divider px-3 py-2 text-sm text-left disabled:text-muted hover:bg-hover aria-pressed:border-focus aria-pressed:bg-selection aria-pressed:text-selection-ink"
            onClick={() => select(key)}
          >
            {release.name} · {branch ? branch.count : "Not planned"}
          </button>
        );
      })}
    </nav>
  );
}

export function Releases(props: Props) {
  const { tree, current, select, editor, choice, workspace, accountId, product } = props;
  const items = backlogItems(tree, current);
  const branches = current.children.filter((c) => c.kind === "epic" || c.kind === "feature");
  const overview = current.kind === "product";
  const canInclude = current.kind === "release" || (current.kind === "epic" && current.release);
  return (
    <div data-product-body data-release-view className={productBody({ list: true })}>
      <PageHeading focus>Releases</PageHeading>
      <AccessFeedback />
      <Choices {...props} />
      {!tree.releases.length && (
        <p className="mt-4 text-muted">No releases yet. Work can stay unscheduled.</p>
      )}
      {overview && editor && (
        <details className="mt-4">
          <summary className="cursor-pointer font-medium text-link">New release</summary>
          {editor}
        </details>
      )}
      {canInclude && (
        <section aria-label="Planned branches" className="mt-5 border-y border-divider py-3">
          <h2 className="text-sm font-semibold">
            Planned {current.kind === "release" ? "epics" : "features"}
          </h2>
          {branches.map((c) => (
            <button
              key={c.key}
              className="mr-3 mt-2 text-sm text-link hover:underline"
              onClick={() => select(c.key)}
            >
              {c.name} · {c.count}
            </button>
          ))}
          {editor && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-medium text-link">
                Add {current.kind === "release" ? "epic" : "feature"}
              </summary>
              {editor}
            </details>
          )}
        </section>
      )}
      <ProgressBreakdown items={items} {...choice} />
      <Distribution items={items} tree={tree} />
      <PbiList
        context={{ accountId, workspaceId: workspace.id, productId: product.id }}
        planning={workspace}
        tree={tree}
        scope={current}
        items={items}
        busy={false}
        label="Release PBIs"
        empty="No PBIs in this release scope."
        renderActions={() => null}
      />
    </div>
  );
}
