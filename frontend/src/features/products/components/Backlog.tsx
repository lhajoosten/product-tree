import { useNavigate } from "@tanstack/react-router";
import { Dropdown } from "@/core/ui/Dropdown";
import { CreationMenu } from "./CreationMenu";
import { BacklogAssignments } from "./BacklogAssignments";
import { useSprintMembership } from "../hooks/use-sprint-membership";
import { useReleaseAssignment } from "../hooks/use-release-assignment";

import { productBody, productHeading } from "@/core/ui/product-layout";
import { ProgressBreakdown, type MeasureChoice } from "./ProgressBreakdown";
import { ArrowDown, ArrowUp, Plus, CalendarDays, ChartNoAxesColumn } from "@/core/icons";
import { skipped } from "@/core/query/query";
import { Button } from "@/core/ui/Button";
import { useMemo } from "react";
import { PbiList } from "./PbiList";
import { PageHeading } from "@/core/components/PageHeading";
import type { Draft, TreeSnapshot, WorkspaceSummary, Item } from "@/api/generated/types.gen";
import { useBacklogPriority } from "@/features/products/hooks/use-backlog-priority";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "@/features/identity/components/controls";
import { backlogItems, type Branch } from "@/features/products/lib/hierarchy";

export const initialFilters = { text: "", open: false, outside: false, progress: false };
type Filters = typeof initialFilters;
type FilterProps = {
  scopeControls: React.ReactNode;
  filters: Filters;
  update: (value: Filters) => void;
};
function BacklogFilters({
  scopeControls,
  filters,
  update,
  total,
  editable,
}: FilterProps & { total: number; editable: boolean }) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const clear = () => update({ ...initialFilters, progress: filters.progress });
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {scopeControls}
        <fieldset
          aria-label="Backlog filters"
          className="flex flex-wrap rounded-lg border border-divider bg-inset p-1"
        >
          {(["all", "open", "outside"] as const).map((field) => (
            <button
              key={field}
              aria-pressed={field === "all" ? !filters.open && !filters.outside : filters[field]}
              className="rounded-md px-2 py-1.5 font-medium text-muted hover:bg-hover aria-pressed:bg-raised aria-pressed:text-foreground aria-pressed:shadow-sm sm:px-2.5"
              onClick={() =>
                update(
                  field === "all"
                    ? { ...filters, open: false, outside: false }
                    : { ...filters, [field]: !filters[field] },
                )
              }
            >
              {field === "all" ? "All " + total : field === "open" ? "Open" : "Unplanned"}
            </button>
          ))}
        </fieldset>
        <button
          aria-pressed={filters.progress}
          aria-label="Progress"
          title="Progress"
          className="rounded-lg p-2 text-muted hover:bg-hover aria-pressed:bg-selection aria-pressed:text-link"
          onClick={() => update({ ...filters, progress: !filters.progress })}
        >
          <ChartNoAxesColumn size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Search backlog"
          placeholder="Find work…"
          className="min-w-0 w-40 flex-1 rounded-lg border border-divider bg-surface px-3 py-2 placeholder:text-muted"
          value={filters.text}
          onChange={(event) => update({ ...filters, text: event.target.value })}
        />
        {editable && (
          <button
            className="flex items-center gap-2 rounded-lg bg-badge px-3 py-2 font-semibold text-link hover:bg-hover"
            onClick={() =>
              void navigate({
                search: ({ sprint }) => ({ view: "sprint", sprint, planning: true }),
                hash: true,
              })
            }
          >
            <CalendarDays size={16} aria-hidden="true" />
            Plan sprint
          </button>
        )}
      </div>
      {(filters.text || filters.open || filters.outside) && (
        <button className="text-link underline" onClick={clear}>
          Clear filters
        </button>
      )}
    </div>
  );
}

function filterBacklog(tree: TreeSnapshot, scoped: Draft[], filters: Filters) {
  const query = filters.text.trim().toLowerCase();
  const features = new Map(tree.features.map((f) => [f.id, f.name]));
  const scheduled = new Set(tree.sprints?.flatMap((plan) => plan.pbi_ids));
  return scoped.filter((item) => {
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
  product: Item;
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
      className="grid size-9 place-items-center rounded-lg hover:bg-hover aria-disabled:cursor-default aria-disabled:text-muted aria-disabled:opacity-30 aria-disabled:hover:bg-transparent"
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
  product,
  tree,
  scope,
  choice,
  scopeControls,
  filters,
  update,
}: Props) {
  const productId = product.id;
  const editable = workspace.role !== "viewer";
  const membership = useSprintMembership(accountId, workspace.id, productId);
  const release = useReleaseAssignment(accountId, workspace.id, productId);
  const priority = useBacklogPriority(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const busy = action.busy || priority.busy || membership.busy || release.busy;
  const scoped = useMemo(() => backlogItems(tree, scope), [tree, scope]);
  const items = useMemo(() => filterBacklog(tree, scoped, filters), [tree, scoped, filters]);
  function move(item: Draft, neighbor: Draft, direction: "up" | "down") {
    void action.run(
      async () => (await priority.run({ item, neighbor })) !== skipped,
      "Could not save this priority change. Review the backlog and try again.",
      { target: item.id + direction },
    );
  }
  return (
    <div data-product-body className={productBody()}>
      <div className={productHeading()}>
        <PageHeading focus>Product backlog</PageHeading>
        {editable && (
          <div className="rounded-lg border border-divider font-semibold">
            <Dropdown
              label="New PBI"
              trigger={
                <>
                  <Plus size={18} aria-hidden="true" />
                  New PBI
                </>
              }
              panelClassName="w-[min(22rem,calc(100%-2rem))] top-40 right-5 min-[1200px]:right-10"
            >
              <CreationMenu
                accountId={accountId}
                product={product}
                workspaceId={workspace.id}
                initial="pbi"
              />
            </Dropdown>
          </div>
        )}
      </div>
      <AccessFeedback />
      {action.feedback && (
        <div className="mt-4">
          <ActionFeedback feedback={action.feedback} />
        </div>
      )}
      {scope && (
        <>
          <BacklogFilters
            scopeControls={scopeControls}
            filters={filters}
            update={update}
            total={scoped.length}
            editable={editable}
          />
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
            renderAssignments={(item, current) => (
              <BacklogAssignments
                item={item}
                tree={tree}
                current={current}
                busy={busy}
                edit={
                  editable
                    ? {
                        sprint: (request) =>
                          void action.run(async () => {
                            await membership.run(request);
                          }, "Could not change the sprint. Review the current plan."),
                        release: (id, body) =>
                          void action.run(async () => {
                            await release.run({ id, body });
                          }, "Could not change the release. Review the current assignment."),
                      }
                    : undefined
                }
              />
            )}
            renderActions={(item, index) =>
              workspace.role !== "viewer" && (
                <div className="col-start-3 row-start-2 flex justify-end @min-[46rem]:col-auto @min-[46rem]:row-auto">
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
