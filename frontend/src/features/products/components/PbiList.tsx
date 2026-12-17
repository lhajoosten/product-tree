import { stages } from "../lib/execution";
import { useRestoreRow } from "@/features/products/hooks/use-restore-row";
import { useMemo, type ReactNode } from "react";
import type { Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import type { Branch } from "@/features/products/lib/hierarchy";
import { PbiInspector } from "./PbiInspector";
import { usePbiInspection } from "@/features/products/hooks/use-pbi-inspection";

function locations(tree: TreeSnapshot) {
  const epics = new Map(tree.epics.map((item) => [item.id, item.name]));
  const features = new Map(
    tree.features.map((item) => [item.id, epics.get(item.epic_id) + " / " + item.name]),
  );
  const releases = new Map(tree.releases.map((item) => [item.id, item.name]));
  const sprints = new Map<string, string>();
  for (const plan of tree.sprints ?? []) for (const id of plan.pbi_ids) sprints.set(id, plan.name);
  const ranks = new Map(
    [...tree.pbis]
      .sort((a, b) => b.priority - a.priority)
      .map((item, index) => [item.id, index + 1]),
  );
  return { features, releases, sprints, ranks };
}

type Props = {
  context: { accountId: string; workspaceId: string; productId: string };
  tree: TreeSnapshot;
  scope: Branch;
  items: Draft[];
  busy: boolean;
  planning?: WorkspaceSummary;
  label: string;
  empty: string;
  renderActions: (item: Draft, index: number) => ReactNode;
};

export function PbiList({
  planning,
  context,
  tree,
  scope,
  items,
  busy,
  label,
  empty,
  renderActions,
}: Props) {
  const ranked = Boolean(planning);
  const list = useRestoreRow();
  const { features, releases, sprints, ranks } = useMemo(() => locations(tree), [tree]);
  const { select, inspection } = usePbiInspection(items, planning ? tree.pbis : undefined);
  return (
    <>
      {!items.length ? (
        <p className="mt-6 rounded-xl border border-dashed border-divider p-6 text-center text-sm text-muted">
          {empty}
        </p>
      ) : (
        <ol
          ref={list}
          aria-label={label}
          aria-busy={busy}
          className="mt-5 divide-y divide-divider border-y border-divider"
        >
          {items.map((item, index) => (
            <li
              key={item.id}
              className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 py-4 has-[button[aria-expanded=true]]:bg-hover sm:flex"
            >
              <span className="relative row-span-2 min-w-5 text-center text-sm font-medium text-muted tabular-nums">
                {ranked ? (
                  <>
                    <span className="sr-only">Product rank </span>
                    {ranks.get(item.id)}
                  </>
                ) : (
                  index + 1
                )}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold">
                  <button
                    className="cursor-pointer rounded-sm text-left wrap-anywhere hover:text-action hover:underline aria-expanded:text-action"
                    data-row-id={item.id}
                    aria-haspopup="dialog"
                    aria-expanded={inspection?.item.id === item.id}
                    onClick={(event) => select({ id: item.id, opener: event.currentTarget })}
                  >
                    {item.name}
                  </button>
                </h2>
                <p className="mt-1 metadata">{features.get(item.feature_id)}</p>
                {ranked && (
                  <p className="mt-1 text-xs text-muted">
                    <strong className="font-medium text-foreground">
                      {stages[item.stage ?? "draft"]}
                    </strong>{" "}
                    · {sprints.get(item.id) ?? "No sprint"} ·{" "}
                    {item.estimate_minutes ? item.estimate_minutes + " min" : "No estimate"}
                  </p>
                )}
              </div>
              <span className="col-start-2 row-start-2 w-fit rounded-md sm:max-w-[25%] bg-badge px-2 py-1 text-xs font-medium text-link">
                {item.release_id
                  ? releases.get(item.release_id)
                  : ranked
                    ? "No release"
                    : "Unscheduled"}
              </span>
              {renderActions(item, index)}
            </li>
          ))}
        </ol>
      )}
      {inspection && (
        <PbiInspector
          key={inspection.item.id}
          {...inspection}
          planning={planning}
          {...context}
          tree={tree}
          byProduct={scope.key.split("/")[0] === "product"}
          count={items.length}
        />
      )}
    </>
  );
}
