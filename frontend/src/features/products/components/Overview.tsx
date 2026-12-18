import { InboxLink } from "./Inbox";
import { RecentActivity } from "./Activity";
import { tv } from "tailwind-variants";
import { useContext, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { Item, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { CalendarDays, Package, Glyph } from "@/core/icons";
import { Creation } from "../lib/creation";
import { hierarchy, type Branch } from "../lib/hierarchy";
import { useRestoreRow } from "../hooks/use-restore-row";
import { usePbiInspection } from "../hooks/use-pbi-inspection";
import { workReferences } from "../lib/work-reference";
import { PbiInspector } from "./PbiInspector";
import { BranchActions } from "./ItemActions";
import { WorkStatus } from "./WorkStatus";
import { Objective } from "./Objective";

type Props = {
  accountId: string;
  workspace: WorkspaceSummary;
  product: Item;
  tree: TreeSnapshot;
  current: Branch;
  select: (key: string) => void;
};
const heading = tv({ base: "text-lg font-semibold" });
const destination = "/workspaces/$workspaceId/products/$productId";
const row = tv({
  base: "flex min-h-12 w-full items-center gap-3 rounded-md py-2 text-left text-sm hover:bg-hover",
});

function BlockedTasks({ tree, select }: { tree: TreeSnapshot; select: Props["select"] }) {
  const names = new Map(tree.tasks?.map((t) => [t.id, t.name]));
  return tree.blockers
    ?.filter((entry) => !entry.resolved_at)
    .map((entry) => (
      <button
        key={entry.id}
        className={row()}
        onClick={() => select("product/task/" + entry.task_id)}
      >
        <span className="min-w-0 flex-1 wrap-anywhere">
          <strong>{names.get(entry.task_id)}</strong>
          <span className="block line-clamp-2 text-muted">{entry.text}</span>
        </span>
        <span className="text-warning">Blocked</span>
        <Glyph icon="right" />
      </button>
    ));
}

function Attention({ tree, workspace, accountId, product, select: openTask }: Props) {
  const items = tree.pbis
    .filter(
      (p) => p.stage === "in_review" || p.stage === "implemented" || p.stage === "ready_for_test",
    )
    .sort((a, b) => b.priority - a.priority);
  const { select, inspection } = usePbiInspection(items, tree.pbis);
  const list = useRestoreRow();
  return (
    <section aria-label="Needs attention">
      <div className="flex items-center justify-between gap-2">
        <h2 className={heading()}>Needs attention</h2>
        <InboxLink workspace={workspace} product={product} tree={tree} />
      </div>
      <div ref={list} className="mt-2 divide-y divide-divider">
        <BlockedTasks tree={tree} select={openTask} />
        {items.map((item) => (
          <button
            key={item.id}
            className={row()}
            data-row-id={item.id}
            aria-haspopup="dialog"
            aria-expanded={inspection?.item.id === item.id}
            onClick={(event) => select({ id: item.id, opener: event.currentTarget })}
          >
            <span className="min-w-0 flex-1 wrap-anywhere">
              <strong>{item.name}</strong>
              <span className="block text-muted">
                {item.stage === "in_review"
                  ? "Waiting for review"
                  : item.stage === "implemented"
                    ? "Check testing requirements"
                    : "Ready for a test decision"}
              </span>
            </span>
            <WorkStatus stage={item.stage ?? "draft"} />
            <Glyph icon="right" />
          </button>
        ))}
        {!items.length && !tree.blockers?.some((b) => !b.resolved_at) && (
          <p className="py-2 text-sm text-muted">Nothing waiting for review or testing.</p>
        )}
      </div>
      {inspection && (
        <PbiInspector
          key={inspection.item.id}
          {...inspection}
          visibleIds={items.map((item) => item.id)}
          editable={workspace.role !== "viewer"}
          reference={workReferences(tree.pbis, "P")(inspection.item.id)}
          planning={workspace}
          accountId={accountId}
          workspaceId={workspace.id}
          productId={product.id}
          tree={tree}
          byProduct
          count={items.length}
        />
      )}
    </section>
  );
}

function Outcomes({ workspace, product, tree, select }: Props) {
  const { open } = useContext(Creation);
  const editable = workspace.role !== "viewer";
  const outcomes = new Map(tree.epics.map((epic) => [epic.id, epic.outcome]));
  const epics = hierarchy(product, tree, true).children;
  return (
    <section aria-label="Outcomes">
      <h2 className={heading()}>Outcomes</h2>
      <div className="mt-2 divide-y divide-divider">
        {epics.map((epic) => (
          <div key={epic.id} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <h3>
                <button className={row()} onClick={() => select(epic.key)}>
                  <Glyph icon="epic" />
                  <span className="font-semibold wrap-anywhere">
                    {epic.name} <span className="metadata">· {epic.count}</span>
                  </span>
                </button>
              </h3>
              <p className="pb-3 pl-7 text-sm wrap-anywhere text-muted">
                {outcomes.get(epic.id) || "No outcome defined yet."}
              </p>
            </div>
            <BranchActions item={epic} create={editable ? open : undefined} />
          </div>
        ))}
        {!epics.length && (
          <p className="py-2 text-sm text-muted">
            {editable ? "Start with an epic. You can plan a release later." : "No epics yet."}
          </p>
        )}
      </div>
    </section>
  );
}

function outsideSprint(tree: TreeSnapshot) {
  const planned = new Set(tree.sprints?.flatMap((sprint) => sprint.pbi_ids));
  const counts = new Map<string, number>();
  for (const item of tree.pbis) {
    if (
      !item.release_id ||
      planned.has(item.id) ||
      ["done", "cancelled", "approved_for_release"].includes(item.stage ?? "draft")
    )
      continue;
    counts.set(item.release_id, (counts.get(item.release_id) ?? 0) + 1);
  }
  return counts;
}

function Plans({ workspace, product, tree }: Props) {
  const params = { workspaceId: workspace.id, productId: product.id };
  const sprints = tree.sprints ?? [];
  const outside = outsideSprint(tree);
  const next = tree.releases
    .filter((r) => !r.accepted)
    .toSorted((a, b) => (a.target_date ?? "never").localeCompare(b.target_date ?? "never"))
    .slice(0, 1);
  return (
    <div className="min-w-0 space-y-4">
      <section className="rounded-xl bg-inset p-4">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">
          <CalendarDays size={16} aria-hidden="true" />
          Sprint plans
        </h2>
        {sprints.map((s) => (
          <Link
            className={row()}
            key={s.id}
            to={destination}
            params={params}
            search={{ view: "sprint", sprint: s.id, board: true }}
            hash="product"
          >
            <span className="min-w-0 flex-1 wrap-anywhere">
              <strong className="block">{s.name}</strong>
              <span className="text-muted">
                {s.state === "active" ? "Active" : s.state === "closed" ? "Closed" : "Planned"}
              </span>
              {s.goal && <span className="mt-1 block text-muted">{s.goal}</span>}
            </span>
            <span className="text-link">{s.closure ? "History" : "Open board"}</span>
            <Glyph icon="right" />
          </Link>
        ))}
        {!sprints.length && (
          <Link
            className="text-sm text-link hover:underline"
            to={destination}
            params={params}
            search={{ view: "sprint" }}
            hash="product"
          >
            View sprints
          </Link>
        )}
      </section>
      <section className="rounded-xl bg-inset p-4">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">
          <Package size={16} aria-hidden="true" />
          Next release
        </h2>
        {next.map((r) => (
          <Link
            className={row()}
            key={r.id}
            to={destination}
            params={params}
            search={{ view: "releases" }}
            hash={r.id}
          >
            <span className="flex-1 font-semibold wrap-anywhere">
              {r.name}
              <span className="block font-normal text-muted">
                {r.target_date ? "Target · " + r.target_date : "No target date"}
              </span>
              {r.promise && (
                <span className="mt-1 block line-clamp-3 font-normal">{r.promise}</span>
              )}
              {outside.has(r.id) && (
                <span className="block font-normal text-muted">
                  {outside.get(r.id)} outside a sprint
                </span>
              )}
            </span>
            <span className="text-link">Review scope</span>
            <Glyph icon="right" />
          </Link>
        ))}
        {!next.length && (
          <p className="text-sm text-muted">
            {tree.releases.length ? "No upcoming release" : "This product has no releases yet"}
          </p>
        )}
      </section>
    </div>
  );
}

export function Overview({ children, ...props }: Props & { children: ReactNode }) {
  return (
    <div data-overview className="@container">
      <Objective {...props} />
      <div className="grid gap-6 @min-[46rem]:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
        <div className="min-w-0 space-y-6">
          <Attention {...props} />
          <Outcomes {...props} />
        </div>
        <div className="min-w-0 space-y-6">
          <Plans {...props} />
          <RecentActivity {...props} />
        </div>
      </div>
      {children}
    </div>
  );
}
