import { actionButton, controlInput } from "@/core/ui/controls";
import { productBody } from "@/core/ui/product-layout";
import { ProgressBreakdown, type MeasureChoice } from "./ProgressBreakdown";
import { ArrowDown, ArrowUp } from "@/core/icons";
import { skipped } from "@/core/query/query";
import { Button } from "@/core/ui/Button";
import { useMemo } from "react";
import { PbiList } from "./PbiList";
import { PageHeading } from "@/core/components/PageHeading";
import type { Draft, TreeSnapshot, WorkspaceSummary } from "@/api/generated/types.gen";
import { useBacklogPriority } from "@/features/products/hooks/use-backlog-priority";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "@/features/identity/components/controls";
import { backlogItems, type Branch } from "@/features/products/lib/hierarchy";

export const initialFilters = { text: "", open: false, outside: false, progress: false };
type Filters = typeof initialFilters;
type FilterProps = { filters: Filters; update: (value: Filters) => void };
function BacklogFilters({ filters, update }: FilterProps) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <input
        type="search"
        aria-label="Search backlog"
        placeholder="Search title or feature"
        className={controlInput({ className: "min-w-36 flex-1" })}
        value={filters.text}
        onChange={(event) => update({ ...filters, text: event.target.value })}
      />
      {(
        [
          ["open", "Open work"],
          ["outside", "No sprint"],
          ["progress", "Progress"],
        ] as const
      ).map(([field, label]) => (
        <button
          key={field}
          aria-pressed={filters[field]}
          className="min-h-9 rounded-lg border border-divider px-2 font-medium hover:bg-hover aria-pressed:border-focus aria-pressed:bg-selection aria-pressed:text-selection-ink"
          onClick={() => update({ ...filters, [field]: !filters[field] })}
        >
          {filters[field] ? "✓ " : ""}
          {label}
        </button>
      ))}
      {(filters.text || filters.open || filters.outside) && (
        <button
          className={actionButton({ tone: "secondary" })}
          onClick={() => update({ ...initialFilters, progress: filters.progress })}
        >
          Clear filters
        </button>
      )}
    </div>
  );
}

function filterBacklog(tree: TreeSnapshot, scope: Branch | undefined, filters: Filters) {
  const query = filters.text.trim().toLowerCase();
  const features = new Map(tree.features.map((f) => [f.id, f.name]));
  const scheduled = new Set(tree.sprints?.flatMap((plan) => plan.pbi_ids));
  return backlogItems(tree, scope).filter((item) => {
    if (filters.open && (item.stage === "done" || item.stage === "cancelled")) return false;
    if (filters.outside && scheduled.has(item.id)) return false;
    return (
      !query ||
      item.name.toLowerCase().includes(query) ||
      features.get(item.feature_id)?.toLowerCase().includes(query)
    );
  });
}

type Props = FilterProps & {
  accountId: string;
  workspace: WorkspaceSummary;
  productId: string;
  tree: TreeSnapshot;
  scope: Branch | undefined;
  choice: MeasureChoice;
};

function Move({
  direction,
  name,
  disabled,
  loading,
  move,
}: {
  direction: "up" | "down";
  name: string;
  disabled: boolean;
  loading: boolean;
  move: () => void;
}) {
  const Arrow = direction === "up" ? ArrowUp : ArrowDown;
  return (
    <Button
      loading={loading}
      aria-label={"Move " + name + " " + direction}
      aria-disabled={disabled}
      className="grid size-9 place-items-center rounded-lg border border-divider text-link hover:bg-hover aria-disabled:cursor-default aria-disabled:border-transparent aria-disabled:text-muted aria-disabled:hover:bg-transparent"
      onClick={() => {
        if (!disabled) move();
      }}
    >
      <Arrow aria-hidden="true" size="17" strokeWidth="1.7" />
    </Button>
  );
}

export function Backlog({
  accountId,
  workspace,
  productId,
  tree,
  scope,
  choice,
  filters,
  update,
}: Props) {
  const priority = useBacklogPriority(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const busy = action.busy || priority.busy;
  const items = useMemo(() => filterBacklog(tree, scope, filters), [tree, scope, filters]);
  function move(item: Draft, neighbor: Draft, direction: "up" | "down") {
    void action.run(
      async () => (await priority.run({ item, neighbor })) !== skipped,
      "Could not save this priority change. Review the backlog and try again.",
      { target: item.id + direction },
    );
  }
  return (
    <div data-product-body className={productBody({ list: true })}>
      <PageHeading focus>Backlog</PageHeading>
      <AccessFeedback />
      {action.feedback && (
        <div className="mt-4">
          <ActionFeedback feedback={action.feedback} />
        </div>
      )}
      {scope && (
        <>
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm text-muted">
            <span>
              <strong className="font-semibold text-link">{scope.name}</strong> · {items.length}{" "}
              {items.length === 1 ? "PBI" : "PBIs"}
            </span>
            <span>Highest priority first</span>
          </div>
          <BacklogFilters filters={filters} update={update} />
          {filters.progress && <ProgressBreakdown items={items} {...choice} />}
          <PbiList
            planning={workspace}
            context={{ accountId, workspaceId: workspace.id, productId }}
            tree={tree}
            scope={scope}
            items={items}
            busy={busy}
            label="Prioritized PBIs"
            empty={
              filters.open || filters.outside || filters.text.trim()
                ? "No PBIs match these filters."
                : "No PBIs in this selection."
            }
            renderActions={(item, index) =>
              workspace.role !== "viewer" && (
                <div className="col-start-3 row-span-2 row-start-1 flex shrink-0 flex-col gap-1 sm:flex-row">
                  <Move
                    direction="up"
                    name={item.name}
                    disabled={busy || index === 0}
                    loading={action.pending === item.id + "up"}
                    move={() => move(item, items[index - 1], "up")}
                  />
                  <Move
                    direction="down"
                    name={item.name}
                    disabled={busy || index === items.length - 1}
                    loading={action.pending === item.id + "down"}
                    move={() => move(item, items[index + 1], "down")}
                  />
                </div>
              )
            }
          />
        </>
      )}
    </div>
  );
}
