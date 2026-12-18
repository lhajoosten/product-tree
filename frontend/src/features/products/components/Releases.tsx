import { groupsFor, Readiness } from "./ReleaseReadiness";
import { ReleasePromise } from "./ReleasePromise";
import { NewWorkButton } from "./NewWorkButton";
import { ItemTitle } from "./Rename";
import { BranchActions } from "./ItemActions";
import { ProgressSummary } from "./SprintProgress";
import { Creation } from "../lib/creation";
import { useContext } from "react";
import type { ReactNode } from "react";
import type { Draft, Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { PageHeading } from "@/core/components/PageHeading";
import { productBody, productHeading } from "@/core/ui/product-layout";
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

function ReleaseOverview(props: Props) {
  const { tree, select, editor } = props;
  const { open } = useContext(Creation);
  const groups = new Map<string | null, Draft[]>();
  for (const pbi of tree.pbis) {
    const key = pbi.release_id;
    const items = groups.get(key) ?? [];
    items.push(pbi);
    groups.set(key, items);
  }
  return (
    <div data-product-body data-release-view className={productBody()}>
      <div className={productHeading()}>
        <PageHeading focus>Releases</PageHeading>
        {editor && <NewWorkButton label="New release" onClick={() => open("release")} />}
      </div>
      <AccessFeedback />
      {!tree.releases.length && (
        <p className="mt-4 text-muted">No releases yet. Work can stay unscheduled.</p>
      )}
      <div className="mt-6 space-y-4">
        {[...tree.releases, { id: null, name: "Unscheduled" }].map((release) => {
          const key = release.id ?? "unscheduled";
          const items = groups.get(release.id) ?? [];
          return (
            <section
              aria-label={release.name}
              key={key}
              className="space-y-4 rounded-xl border border-divider p-4 sm:p-5"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="mr-auto text-xl font-semibold wrap-anywhere">
                  <ItemTitle
                    item={{
                      id: key,
                      name: release.name,
                      kind: release.id ? "release" : "unscheduled",
                    }}
                  />
                </h2>
                <button
                  className="shrink-0 rounded-md bg-badge px-3 py-2 text-sm font-semibold text-link hover:bg-hover"
                  onClick={() => select(key)}
                >
                  View scope <span aria-hidden="true">→</span>
                </button>
                <BranchActions
                  item={{
                    id: key,
                    key,
                    name: release.name,
                    kind: release.id ? "release" : "unscheduled",
                  }}
                  create={editor ? open : undefined}
                />
              </div>
              {release.id && <ReleasePromise {...props} id={release.id} />}
              <ProgressSummary planned={items} />
              <Distribution items={items} tree={tree} />
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function Releases(props: Props) {
  const { tree, current, select, editor, choice } = props;
  const items = backlogItems(tree, current);
  const branches = current.children.filter((c) => c.kind === "epic" || c.kind === "feature");
  if (current.kind === "product") return <ReleaseOverview {...props} />;

  const canInclude = current.kind === "release" || (current.kind === "epic" && current.release);
  return (
    <div data-product-body data-release-view className={productBody()}>
      <PageHeading focus>Releases</PageHeading>
      <AccessFeedback />
      {current.release && (
        <ReleasePromise key={current.release} {...props} id={current.release} detail />
      )}
      <Choices {...props} />
      {!tree.releases.length && (
        <p className="mt-4 text-muted">No releases yet. Work can stay unscheduled.</p>
      )}
      <button className="mt-3 text-sm text-link hover:underline" onClick={() => select("product")}>
        All releases
      </button>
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
          {editor && !tree.releases.find((r) => r.id === current.release)?.accepted && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-medium text-link">
                Add {current.kind === "release" ? "epic" : "feature"}
              </summary>
              {editor}
            </details>
          )}
        </section>
      )}
      <ReleaseWork {...props} items={items} />
      <details className="mt-5">
        <summary className="cursor-pointer text-sm font-medium text-link">
          Selection progress and sprint distribution
        </summary>
        <ProgressBreakdown items={items} {...choice} />
        <Distribution items={items} tree={tree} />
      </details>
    </div>
  );
}

function ReleaseWork({
  current,
  tree,
  accountId,
  workspace,
  product,
  items,
  select,
}: Props & { items: Draft[] }) {
  const groups = current.release ? groupsFor(items) : undefined;
  return (
    <div className="@container">
      <div
        data-release={Boolean(current.release)}
        className="grid gap-5 @min-[52rem]:data-[release=true]:grid-cols-[minmax(0,1fr)_17rem]"
      >
        {current.release && (
          <aside className="mt-5 self-start space-y-4 @min-[52rem]:col-start-2 @min-[52rem]:row-start-1">
            <Readiness
              key={current.release}
              tree={tree}
              current={current}
              select={select}
              accountId={accountId}
              productId={product.id}
              workspace={workspace}
            />
          </aside>
        )}
        <div className="min-w-0 @min-[52rem]:col-start-1 @min-[52rem]:row-start-1">
          <PbiList
            context={{ accountId, workspaceId: workspace.id, productId: product.id }}
            planning={workspace}
            tree={tree}
            scope={current}
            items={groups?.flatMap((group) => group.items) ?? items}
            groups={groups}
            busy={false}
            label="Release PBIs"
            empty="No PBIs in this release scope."
            renderActions={() => null}
          />
        </div>
      </div>
    </div>
  );
}
