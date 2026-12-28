import { useWorkSelection } from "../hooks/use-work-selection";
import { itemScope } from "../lib/hierarchy";
import { ItemActions } from "./ItemActions";
import { useListOrigin } from "../hooks/use-list-origin";
import { workReferences } from "../lib/work-reference";
import { tv } from "tailwind-variants";
import { stages } from "../lib/execution";
import { useRestoreRow } from "@/features/products/hooks/use-restore-row";
import { Ordering } from "../lib/ordering";
import { useContext, useState, useMemo, type ReactNode } from "react";
import type { Draft, TreeSnapshot, WorkspaceSummary, SprintPlan } from "@/api/generated/types.gen";
import type { Branch } from "@/features/products/lib/hierarchy";
import { PbiInspector } from "./PbiInspector";
import { usePbiInspection } from "@/features/products/hooks/use-pbi-inspection";

function locations(tree: TreeSnapshot) {
  const epics = new Map(tree.epics.map((item) => [item.id, item.name]));
  const features = new Map(
    tree.features.map((item) => [item.id, epics.get(item.epic_id) + " / " + item.name]),
  );
  const releases = new Map(tree.releases.map((item) => [item.id, item.name]));
  const sprints = new Map<string, SprintPlan>();
  for (const plan of tree.sprints ?? []) for (const id of plan.pbi_ids) sprints.set(id, plan);
  const ranks = new Map(
    [...tree.pbis]
      .sort((a, b) => b.priority - a.priority)
      .map((item, index) => [item.id, index + 1]),
  );
  const featureNames = new Map(tree.features.map((f) => [f.id, f.name]));
  return {
    features,
    featureNames,
    releases,
    sprints,
    ranks,
    reference: workReferences(tree.pbis, "P"),
  };
}

const layout = tv({
  slots: {
    line: "grid items-center gap-x-2 gap-y-1.5",
    rank: "relative min-w-5 text-center text-sm font-medium text-muted tabular-nums",
    title: "min-w-0 flex-1",
  },
  variants: {
    table: {
      true: {
        line: "grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,1fr)] @min-[41rem]:grid-cols-[1.25rem_minmax(0,1fr)_8rem_5.75rem_5.75rem_4.5rem_2.25rem] @min-[53rem]:grid-cols-[1.25rem_minmax(0,1fr)_9rem_7rem_7rem_5rem_2.25rem]",
        rank: "row-start-1 @min-[41rem]:row-auto",
        title:
          "col-start-2 col-span-2 row-start-1 pr-10 @min-[41rem]:col-auto @min-[41rem]:row-auto @min-[41rem]:pr-0",
      },
      false: { line: "grid-cols-[auto_1fr_auto] gap-x-3 gap-y-2 sm:flex", rank: "row-span-2" },
    },
  },
});

type Props = {
  context: { accountId: string; workspaceId: string; productId: string };
  tree: TreeSnapshot;
  scope: Branch;
  items: Draft[];
  busy: boolean;
  planning?: WorkspaceSummary;
  canEditDraft?: boolean;
  includedCount?: number;
  groups?: { heading: string; items: Draft[] }[];
  label: string;
  empty: string;
  renderSelection?: (item: Draft) => ReactNode;
  renderAssignments?: (item: Draft, current?: SprintPlan) => ReactNode;
  renderActions: (item: Draft, index: number) => ReactNode;
};

function RowDescription({
  item,
  details,
  table,
  ranked,
}: {
  item: Draft;
  details: ReturnType<typeof locations>;
  table: boolean;
  ranked: boolean;
}) {
  const { features, featureNames, sprints } = details;
  const estimate = item.estimate_minutes ? item.estimate_minutes + " min" : "No estimate";
  return (
    <>
      {table ? (
        <p className="mt-0.5 flex min-w-0 items-baseline gap-x-2 text-[13px] text-muted">
          <span className="identifier shrink-0 max-w-[55%] wrap-anywhere" title={item.id}>
            {details.reference(item.id)}
          </span>
          <span className="truncate" title={features.get(item.feature_id)}>
            {featureNames.get(item.feature_id)}
          </span>
          <span className="sr-only">{estimate}</span>
        </p>
      ) : (
        <p className="mt-1 metadata wrap-anywhere">
          <span className="identifier">{details.reference(item.id)}</span> ·{" "}
          {!ranked && (
            <>
              {stages[item.stage ?? "draft"]} · {sprints.get(item.id)?.name ?? "No sprint"}
              <br />
            </>
          )}
          {features.get(item.feature_id)}
        </p>
      )}
      {ranked && !table && (
        <p className="mt-1 text-xs text-muted">
          <strong className="font-medium text-foreground">{stages[item.stage ?? "draft"]}</strong> ·{" "}
          {sprints.get(item.id)?.name ?? "No sprint"} · {estimate}
        </p>
      )}
    </>
  );
}

export function PbiList({
  planning,
  canEditDraft,
  includedCount,
  groups,
  context,
  tree,
  scope,
  items,
  busy,
  label,
  empty,
  renderActions,
  renderAssignments,
  renderSelection,
}: Props) {
  const { line, rank, title } = layout({ table: Boolean(renderAssignments) });
  const ranked = Boolean(planning);
  const order = useContext(Ordering);
  const visible = items.map((i) => i.id);
  const list = useRestoreRow();
  const selected = useWorkSelection();
  const { remember } = useListOrigin();
  const byProduct = scope.key.split("/")[0] === "product";
  const details = useMemo(() => locations(tree), [tree]);
  const { releases, sprints, ranks } = details;
  const { select, inspection } = usePbiInspection(items, planning ? tree.pbis : undefined, list);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const candidates =
    includedCount === undefined
      ? []
      : items
          .slice(includedCount)
          .filter(
            (item) =>
              !term ||
              [
                item.name,
                details.reference(item.id),
                details.featureNames.get(item.feature_id),
                sprints.get(item.id)?.name,
              ].some((value) => value?.toLowerCase().includes(term)),
          );
  function rows(group: Draft[], name: string, placeholder: string) {
    return (
      <>
        {!group.length ? (
          <p className="mt-6 rounded-xl border border-dashed border-divider p-6 text-center text-sm text-muted">
            {placeholder}
          </p>
        ) : (
          <div className="@container relative mt-4">
            {renderAssignments && (
              <div
                aria-hidden="true"
                className={line({
                  className:
                    "hidden rounded-t-lg bg-inset px-1 py-2.5 text-xs text-muted @min-[41rem]:grid",
                })}
              >
                <span className="text-center">#</span>
                <span>Backlog item</span>
                <span>Status</span>
                <span>Release</span>
                <span>Sprint</span>
                <span className="text-center">Priority</span>
              </div>
            )}
            <ol
              aria-label={name}
              aria-busy={busy}
              className="divide-y divide-divider border-y border-divider"
            >
              {group.map((item, index) => {
                const actions = (
                  <ItemActions
                    id={item.id}
                    kind="pbi"
                    visibleIds={visible}
                    name={item.name}
                    itemKey={itemScope(byProduct, item.release_id) + "/pbi/" + item.id}
                    rememberRow={() =>
                      remember(
                        item.id,
                        list.current?.closest("[data-product-content]")?.scrollTop ?? 0,
                      )
                    }
                  />
                );
                return (
                  <li
                    key={item.id}
                    data-work-id={item.id}
                    aria-current={selected.id === item.id || undefined}
                    className={line({
                      className:
                        "px-1 py-2 has-[button[aria-expanded=true]]:bg-hover aria-[current=true]:bg-selection aria-[current=true]:inset-ring-1 aria-[current=true]:inset-ring-focus",
                    })}
                  >
                    <span className={rank()}>
                      {ranked ? (
                        <>
                          <span className="sr-only">Product rank </span>
                          {ranks.get(item.id)}
                        </>
                      ) : (
                        index + 1
                      )}
                    </span>
                    <div className={title()}>
                      <div className="flex items-center justify-between gap-1">
                        {renderSelection?.(item)}
                        <h2 className="min-w-0 flex-1 font-semibold">
                          <button
                            {...(ranked && !busy
                              ? order?.drag({ ...item, kind: "pbi" }, visible)
                              : undefined)}
                            title={item.name}
                            className="data-[drop]:outline-2 data-[drop]:outline-focus min-h-6 cursor-pointer rounded-sm text-left wrap-anywhere hover:text-action hover:underline aria-expanded:text-action"
                            data-row-id={item.id}
                            aria-haspopup="dialog"
                            aria-expanded={inspection?.item.id === item.id}
                            onClick={(event) =>
                              select({ id: item.id, opener: event.currentTarget })
                            }
                          >
                            {item.name}
                          </button>
                        </h2>
                        {!renderAssignments && actions}
                      </div>
                      <RowDescription
                        item={item}
                        details={details}
                        table={Boolean(renderAssignments)}
                        ranked={ranked}
                      />
                    </div>
                    {renderAssignments ? (
                      renderAssignments(item, sprints.get(item.id))
                    ) : (
                      <span className="col-start-2 row-start-2 w-fit rounded-md max-w-full wrap-anywhere bg-badge px-2 py-1 text-xs font-medium text-link">
                        {item.release_id
                          ? releases.get(item.release_id)
                          : ranked
                            ? "No release"
                            : "Unscheduled"}
                      </span>
                    )}
                    {renderActions(item, index)}
                    {renderAssignments && (
                      <div className="col-start-3 row-start-1 justify-self-end @min-[41rem]:col-start-7 @min-[41rem]:row-auto">
                        {actions}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <div ref={list} className="@container">
        {includedCount === undefined ? (
          groups && items.length ? (
            groups.map((group, i) => (
              <section key={group.heading} className="mt-5">
                <h3 className="section-title">
                  {group.heading} · {group.items.length}
                </h3>
                {rows(group.items, i === 0 ? label : group.heading, empty)}
              </section>
            ))
          ) : (
            rows(items, label, empty)
          )
        ) : (
          <div className="mt-5 grid gap-6 @min-[54rem]:grid-cols-2">
            <section className="min-w-0">
              <h3 className="section-title flex min-h-10 items-center">
                Included · {includedCount}
              </h3>
              {rows(
                items.slice(0, includedCount),
                "Included",
                "No work included in this selection.",
              )}
            </section>
            <section className="min-w-0">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="section-title">Product backlog · {candidates.length}</h3>
                <input
                  type="search"
                  aria-label="Find candidates"
                  placeholder="Find candidates…"
                  className="min-h-10 w-44 max-w-full rounded-lg border border-divider bg-surface px-3 text-sm placeholder:text-muted"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              {rows(
                candidates,
                label,
                term ? "No matching candidates." : "No more candidates in this selection.",
              )}
            </section>
          </div>
        )}
      </div>
      {inspection && (
        <PbiInspector
          key={inspection.item.id}
          {...inspection}
          visibleIds={visible}
          editable={planning ? planning.role !== "viewer" : Boolean(canEditDraft)}
          reference={details.reference(inspection.item.id)}
          planning={planning}
          {...context}
          tree={tree}
          byProduct={byProduct}
          count={items.length}
        />
      )}
    </>
  );
}
