import { InboxLink } from "./Inbox";
import { NewWorkButton } from "./NewWorkButton";
import { workReferences } from "../lib/work-reference";
import { useNavigate } from "@tanstack/react-router";
import { Creation } from "../lib/creation";
import { BacklogAssignments } from "./BacklogAssignments";
import { useSprintMembership } from "../hooks/use-sprint-membership";
import { useReleaseAssignment } from "../hooks/use-release-assignment";

import { productBody, productHeading } from "@/core/ui/product-layout";
import { ProgressBreakdown, type MeasureChoice } from "./ProgressBreakdown";
import { X, ArrowDown, ArrowUp, CalendarDays, ChartNoAxesColumn } from "@/core/icons";
import { skipped } from "@/core/query/query";
import { Button } from "@/core/ui/Button";
import { useContext, useId, useMemo } from "react";
import { PbiList } from "./PbiList";
import { PageHeading } from "@/core/components/PageHeading";
import type { Draft, TreeSnapshot, WorkspaceSummary, Item } from "@/api/generated/types.gen";
import { useBacklogPriority } from "@/features/products/hooks/use-backlog-priority";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { AccessFeedback, ActionFeedback } from "@/features/identity/components/controls";
import { backlogItems, type Branch } from "@/features/products/lib/hierarchy";

const views = ["Open", "All", "No sprint", "No release", "No estimate"] as const;
type View = (typeof views)[number];
type Filters = { text: string; view: View; progress: boolean };
export const initialFilters: Filters = { text: "", view: "Open", progress: false };
type FilterProps = {
  scopeControls: React.ReactNode;
  filters: Filters;
  update: (value: Filters) => void;
};
function BacklogFilters({
  scopeControls,
  filters,
  update,
  counts,
  editable,
}: FilterProps & { counts: Record<View, number>; editable: boolean }) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const countId = useId();
  const clear = () => update({ ...initialFilters, progress: filters.progress });
  return (
    <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
      <div className="flex min-w-0 max-w-full flex-wrap items-start gap-1">
        {scopeControls}
        <fieldset
          aria-label="Backlog filters"
          className="flex min-h-10 min-w-0 max-w-full flex-wrap @max-[42rem]:max-w-[calc(100%-5rem)] rounded-lg border border-divider bg-inset p-1"
        >
          {views.map((view, index) => (
            <button
              key={view}
              aria-label={view}
              aria-describedby={countId + index}
              aria-pressed={filters.view === view}
              className="shrink-0 rounded-md px-2 py-1 font-medium whitespace-nowrap text-muted hover:bg-hover aria-pressed:bg-raised aria-pressed:text-foreground aria-pressed:shadow-sm"
              onClick={() => update({ ...filters, view })}
            >
              {view}{" "}
              <span id={countId + index} className="text-xs tabular-nums">
                {counts[view]}
                <span className="sr-only"> work items</span>
              </span>
            </button>
          ))}
        </fieldset>
        <button
          aria-pressed={filters.progress}
          aria-label="Progress"
          title="Progress"
          className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover aria-pressed:bg-selection aria-pressed:text-link"
          onClick={() => update({ ...filters, progress: !filters.progress })}
        >
          <ChartNoAxesColumn size={17} aria-hidden="true" />
        </button>
        <button
          aria-label="Clear filters"
          title="Clear filters"
          className="grid min-h-10 min-w-8 place-items-center px-1 text-link hover:underline disabled:invisible"
          disabled={!filters.text && filters.view === "Open"}
          onClick={clear}
        >
          <span className="hidden @min-[42rem]:inline">Clear filters</span>
          <X size={16} aria-hidden="true" className="@min-[42rem]:hidden" />
        </button>
      </div>
      <div className="ml-auto flex w-full @min-[42rem]:w-76 max-w-full flex-wrap items-center justify-end gap-2">
        <input
          type="search"
          aria-label="Search backlog"
          placeholder="Find work…"
          className="min-h-10 min-w-0 w-40 flex-1 rounded-lg border border-divider bg-surface px-3 py-2 placeholder:text-muted"
          value={filters.text}
          onChange={(event) => update({ ...filters, text: event.target.value })}
        />
        {editable && (
          <button
            className="flex min-h-10 items-center gap-2 rounded-lg bg-badge px-3 py-2 font-semibold text-link hover:bg-hover"
            onClick={() =>
              void navigate({
                search: ({ sprint, board }) => ({ view: "sprint", sprint, board, planning: true }),
                hash: true,
              })
            }
          >
            <CalendarDays size={16} aria-hidden="true" />
            Plan sprint
          </button>
        )}
      </div>
    </div>
  );
}

function filterBacklog(
  tree: TreeSnapshot,
  scoped: Draft[],
  filters: Filters,
  reference: (id: string) => string,
) {
  const query = filters.text.trim().toLowerCase();
  const features = new Map(tree.features.map((f) => [f.id, f.name]));
  const scheduled = new Set(tree.sprints?.flatMap((plan) => plan.pbi_ids));
  const all = scoped.filter((item) => {
    return (
      !query ||
      reference(item.id).toLowerCase().includes(query) ||
      item.name.toLowerCase().includes(query) ||
      features.get(item.feature_id)?.toLowerCase().includes(query)
    );
  });
  const open = all.filter((item) => item.stage !== "done" && item.stage !== "cancelled");
  const groups = {
    Open: open,
    All: all,
    "No sprint": open.filter((item) => !scheduled.has(item.id)),
    "No release": open.filter((item) => !item.release_id),
    "No estimate": open.filter((item) => item.estimate_minutes == null),
  };
  return {
    items: groups[filters.view],
    counts: {
      Open: open.length,
      All: all.length,
      "No sprint": groups["No sprint"].length,
      "No release": groups["No release"].length,
      "No estimate": groups["No estimate"].length,
    },
  };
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
  const { open } = useContext(Creation);
  const productId = product.id;
  const editable = workspace.role !== "viewer";
  const membership = useSprintMembership(accountId, workspace.id, productId);
  const release = useReleaseAssignment(accountId, workspace.id, productId);
  const priority = useBacklogPriority(accountId, workspace.id, productId);
  const action = useIdentityAction();
  const busy = action.busy || priority.busy || membership.busy || release.busy;
  const scoped = useMemo(() => backlogItems(tree, scope), [tree, scope]);
  const reference = useMemo(() => workReferences(tree.pbis, "P"), [tree.pbis]);
  const { items, counts } = useMemo(
    () => filterBacklog(tree, scoped, filters, reference),
    [tree, scoped, filters, reference],
  );
  function move(item: Draft, neighbor: Draft, direction: "up" | "down") {
    void action.run(
      async () => (await priority.run({ item, neighbor })) !== skipped,
      "Could not save this priority change. Review the backlog and try again.",
      { target: item.id + direction },
    );
  }
  return (
    <div data-product-body className={productBody({ className: "@container" })}>
      <div className={productHeading()}>
        <PageHeading focus>Product backlog</PageHeading>
        <div className="flex flex-wrap items-center gap-2">
          <InboxLink workspace={workspace} product={product} tree={tree} />
          {editable && <NewWorkButton label="New PBI" onClick={() => open("pbi")} />}
        </div>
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
            counts={counts}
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
              scoped.length > 0 || filters.text.trim()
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
                <div className="col-start-3 row-start-2 flex justify-end @min-[41rem]:col-auto @min-[41rem]:row-auto">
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
