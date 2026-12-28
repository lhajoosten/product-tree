import { useListOrigin } from "../hooks/use-list-origin";
import { useWorkOnline } from "../hooks/use-work-online";
import { useWorkSelection } from "../hooks/use-work-selection";
import { ItemActions } from "./ItemActions";
import { lanes, laneFor } from "../lib/sprint-lanes";
import { workReferences } from "../lib/work-reference";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useAppQuery } from "@/core/query/query";
import { execution, labels } from "../lib/execution";
import type {
  Action,
  Execution,
  Draft,
  Stage,
  TaskSummary,
  TreeSnapshot,
  WorkspaceSummary,
} from "@/api/generated/types.gen";
import { PbiInspector } from "./PbiInspector";
import { usePbiInspection } from "../hooks/use-pbi-inspection";
import { useRestoreRow } from "../hooks/use-restore-row";
import { Eye, ListChecks } from "@/core/icons";
import { WorkStatus } from "./WorkStatus";
import { ExecutionActions, ExecutionPanel } from "./ExecutionPanel";

type Props = {
  workspace: WorkspaceSummary;
  items: Draft[];
  tree: TreeSnapshot;
  accountId: string;
  workspaceId: string;
  productId: string;
};

type Card = { item: Draft; tasks: TaskSummary[]; task?: TaskSummary; stage: Stage };
function tasksByParent(tree: TreeSnapshot) {
  const groups = new Map<string, TaskSummary[]>();
  for (const task of tree.tasks ?? []) {
    const group = groups.get(task.pbi_id);
    if (group) group.push(task);
    else groups.set(task.pbi_id, [task]);
  }
  return groups;
}

function boardCards(items: Draft[], tree: TreeSnapshot, individual: boolean) {
  const groups = tasksByParent(tree);
  const cards: Card[] = [];
  for (const item of items) {
    const tasks = groups.get(item.id) ?? [];
    if (individual && tasks.length) {
      for (const task of tasks) cards.push({ item, tasks, task, stage: task.stage ?? "todo" });
    } else cards.push({ item, tasks, stage: item.stage ?? "draft" });
  }
  return cards;
}

type TaskSelection = { selected?: string; select: (id: string | undefined) => void };

function hasDirectActions({ task, tasks, stage }: Card) {
  return Boolean(task) || !tasks.length || stage === "draft";
}

function CardActions({
  card,
  context,
  selection,
}: {
  card: Card;
  context: Props;
  selection: TaskSelection;
}) {
  const { item, task, tasks } = card;
  const { workspaceId, productId, tree, accountId } = context;
  const path = { workspace_id: workspaceId, product_id: productId, pbi_id: item.id };
  return (
    <div className="mt-3 border-t border-divider">
      {hasDirectActions(card) && (
        <ExecutionActions accountId={accountId} path={path} tree={tree} taskId={task?.id} />
      )}
      {!task && tasks.length > 0 && (
        <ul aria-label={"Tasks for " + item.name}>
          {tasks.map((child) => (
            <li className="mt-3 grid gap-1 text-sm" key={child.id}>
              <strong>{child.name}</strong>
              <WorkStatus stage={child.stage ?? "todo"} />
              <ExecutionPanel
                accountId={accountId}
                path={path}
                tree={tree}
                taskId={child.id}
                disclosure={{
                  open: selection.selected === child.id,
                  toggle: () =>
                    selection.select(selection.selected === child.id ? undefined : child.id),
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CardFooter({
  card,
  feature,
  individual,
}: {
  card: Card;
  feature?: string;
  individual: boolean;
}) {
  const { task, item, tasks, stage } = card;
  const completed = tasks.filter((child) => child.stage === "completed").length;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
      {task ? (
        <Link
          from="/workspaces/$workspaceId/products/$productId"
          hash={"product/pbi/" + item.id}
          search={({ sprint }) => ({ sprint, board: true })}
          className="inline-flex items-center hover:underline"
        >
          PBI · {item.name}
        </Link>
      ) : (
        <span>{feature}</span>
      )}
      {!tasks.length && (
        <span data-individual={individual} className="text-xs data-[individual=false]:sr-only">
          PBI without tasks
        </span>
      )}
      <span className="flex flex-wrap items-center gap-2">
        {!task && tasks.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <ListChecks aria-hidden="true" size={16} />
            {completed}/{tasks.length}
          </span>
        )}
        <WorkStatus stage={stage} />
      </span>
    </div>
  );
}

function isForward(action: Action) {
  return !["reopen", "restore", "cancel", "request_changes"].includes(action);
}

function recommendation(view: Execution | undefined, card: Card) {
  const { task } = card;
  const direct = hasDirectActions(card);
  const work = task ? view?.tasks.find((t) => t.task_id === task.id) : view?.parent;
  const child = !direct ? view?.tasks.find((t) => t.actions.some(isForward)) : undefined;
  const action = (direct ? work : child)?.actions.find(isForward);
  const target = card.tasks.find((t) => t.id === child?.task_id);
  const label = action
    ? labels[action] + (target ? " · " + target.name : "")
    : view
      ? "View status"
      : "Next action";
  return { target, label };
}

function BoardAction({
  card,
  context,
  open,
}: {
  card: Card;
  context: Props;
  open: (child?: string) => void;
}) {
  // Fetch permissions only on intent. The expanded form rechecks the exact revision.
  const [interested, setInterested] = useState(false);
  const online = useWorkOnline();
  const { item, task } = card;
  const query = useAppQuery(
    {
      ...execution(context.accountId, {
        workspace_id: context.workspaceId,
        product_id: context.productId,
        pbi_id: item.id,
      }),
      gcTime: 0,
    },
    interested && online,
  );
  const { label, target } = recommendation(
    online && query.isSuccess && !query.isFetching ? query.data : undefined,
    card,
  );
  return (
    <button
      type="button"
      className="mt-2 min-h-9 w-full rounded-md bg-inset px-2 py-1 text-sm font-medium wrap-anywhere text-action hover:bg-hover"
      aria-label={label + " for " + (task ?? item).name}
      onFocus={() => setInterested(true)}
      onPointerEnter={() => setInterested(true)}
      onClick={() => open(target?.id)}
    >
      {label}
    </button>
  );
}

function WorkCard({
  individual,
  inspect,
  visibleIds,
  reference,
  card,
  context,
  feature,
  release,
  expanded,
  toggle,
  selection,
}: {
  individual: boolean;
  inspect: ReturnType<typeof usePbiInspection>["select"];
  visibleIds: string[];
  reference: string;
  selection: TaskSelection;
  card: Card;
  context: Props;
  feature?: string;
  release?: string;
  expanded: boolean;
  toggle: (child?: string) => void;
}) {
  const { item, task } = card;
  const selected = useWorkSelection();
  const { remember } = useListOrigin();
  const work = task ?? item;
  const blockers = (context.tree.blockers ?? []).filter(
    (b) =>
      !b.resolved_at && (task ? task.id === b.task_id : card.tasks.some((t) => t.id === b.task_id)),
  );
  const itemKey = (task ? "product/task/" : "product/pbi/") + work.id;
  return (
    <article
      aria-label={work.name}
      data-work-id={item.id}
      aria-current={(!task && selected.id === item.id) || undefined}
      data-related={task && selected.id === item.id ? true : undefined}
      className="@container/card relative min-w-0 rounded-lg border border-divider bg-raised p-3.5 hover:border-focus data-[related=true]:border-focus aria-[current=true]:border-focus aria-[current=true]:ring-1 aria-[current=true]:ring-focus"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-1 text-sm text-muted">
        <Link
          from="/workspaces/$workspaceId/products/$productId"
          hash={itemKey}
          onClick={(event) => {
            if (task || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            remember(
              item.id,
              event.currentTarget.closest("[data-product-content]")?.scrollTop ?? 0,
            );
          }}
          search={({ sprint }) => ({ sprint, board: true })}
          className="identifier inline-flex max-w-[calc(100%-2.75rem)] items-center wrap-anywhere hover:underline"
          aria-label={(task ? "Open task " : "Open full PBI ") + work.name}
          title={work.id}
        >
          {reference}
        </Link>
        <span
          title={release ?? "Unscheduled"}
          className="order-last min-w-0 basis-full truncate @min-[13rem]/card:order-none @min-[13rem]/card:ml-auto @min-[13rem]/card:basis-auto @min-[13rem]/card:flex-1 @min-[13rem]/card:text-right"
        >
          {release ?? "Unscheduled"}
        </span>
        {!task && (
          <button
            type="button"
            className="ml-auto grid size-9 shrink-0 place-items-center rounded-lg hover:bg-hover hover:text-link"
            data-row-id={item.id}
            aria-haspopup="dialog"
            aria-label={"Inspect " + item.name}
            title="Inspect PBI"
            onClick={(event) => inspect({ id: item.id, opener: event.currentTarget })}
          >
            <Eye size={16} aria-hidden="true" />
          </button>
        )}
        <ItemActions
          visibleIds={visibleIds}
          id={work.id}
          kind={task ? "task" : "pbi"}
          name={work.name}
          itemKey={itemKey}
        />
      </div>
      <h4 className="mt-3 font-semibold">
        <button
          className="w-full cursor-pointer text-left hover:underline"
          aria-expanded={expanded}
          onClick={() => toggle()}
          title="Actions and history"
        >
          {work.name}
        </button>
      </h4>
      <CardFooter individual={individual} card={card} feature={feature} />
      {blockers.map((b) => (
        <p key={b.id} className="mt-2 text-sm text-warning wrap-anywhere">
          Blocked · {b.text}
        </p>
      ))}
      {!expanded && context.workspace.role !== "viewer" && (
        <BoardAction card={card} context={context} open={toggle} />
      )}
      {expanded && <CardActions card={card} context={context} selection={selection} />}
    </article>
  );
}

function visibleLanes(cards: Card[]) {
  return lanes
    .map((lane) => ({ lane, group: cards.filter((card) => laneFor[card.stage] === lane) }))
    .filter(({ lane, group }) => group.length || (lane !== "cancelled" && lane !== "implemented"));
}

function TaskCount({ cards }: { cards: Card[] }) {
  const tasks = cards.filter((c) => c.task);
  const standalone = cards.length - tasks.length;
  return (
    <>
      {tasks.filter((c) => c.stage === "completed").length} of {tasks.length} tasks completed
      {standalone > 0 && (
        <>
          {" "}
          · {standalone} {standalone === 1 ? "PBI" : "PBIs"} without tasks
        </>
      )}
    </>
  );
}
export function SprintBoard(props: Props) {
  const list = useRestoreRow();
  const workSelection = useWorkSelection();
  const inspector = usePbiInspection(props.items, props.tree.pbis, list);
  const { inspection } = inspector;
  const [individual, setIndividual] = useState(false);
  // Lane changes remount a card. Keep its active task available after a transition.
  const [opened, setOpened] = useState<string>();
  const [selected, select] = useState<string>();
  function open(id: string | undefined) {
    setOpened(id);
    select(undefined);
  }
  const pbiCode = workReferences(props.tree.pbis, "P");
  const taskCode = workReferences(props.tree.tasks ?? [], "T");
  const cards = boardCards(props.items, props.tree, individual);
  const visibleIds = cards.map(({ item, task }) => task?.id ?? item.id);
  const columns = visibleLanes(cards);
  const active = individual ? (selected ?? opened) : opened;
  const features = new Map(props.tree.features.map((f) => [f.id, f.name]));
  const releases = new Map(props.tree.releases.map((r) => [r.id, r.name]));
  return (
    <section aria-label="Sprint work" className="@container mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          className="flex items-center gap-2 rounded-lg border border-divider px-3 py-2 font-semibold hover:bg-hover"
          aria-pressed={individual}
          onClick={() => setIndividual(!individual)}
        >
          <ListChecks size={18} aria-hidden="true" />
          {individual ? "Group by PBI" : "Show individual tasks"}
        </button>
        <p className="text-sm text-muted">
          {individual ? (
            <TaskCount cards={cards} />
          ) : (
            <>
              {cards.length} {cards.length === 1 ? "work item" : "work items"}
            </>
          )}
        </p>
      </div>
      {!cards.length ? (
        <p className="mt-6 text-muted">No sprint work in this selection.</p>
      ) : (
        <div
          ref={list}
          data-lanes={columns.length}
          className="mt-3 grid gap-3 @min-[34rem]:grid-cols-2 @min-[60rem]:grid-cols-4 @min-[60rem]:data-[lanes=5]:grid-cols-5 @min-[60rem]:data-[lanes=6]:grid-cols-3 @min-[72rem]:data-[lanes=6]:grid-cols-6"
        >
          {columns.map(({ lane, group }) => {
            return (
              <section key={lane} className="min-w-0 space-y-3 rounded-xl bg-inset p-3 pb-5">
                <h3 className="flex items-center justify-between gap-2 text-sm">
                  {lane === "todo" ? "To do" : <WorkStatus stage={lane} />}
                  <span className="text-muted">{group.length}</span>
                </h3>
                {group.map((card) => {
                  const id = card.task?.id ?? card.item.id;
                  return (
                    <WorkCard
                      individual={individual}
                      inspect={inspector.select}
                      visibleIds={visibleIds}
                      reference={card.task ? taskCode(id) : pbiCode(id)}
                      key={id}
                      card={card}
                      context={props}
                      feature={features.get(card.item.feature_id)}
                      release={releases.get(card.item.release_id ?? "")}
                      selection={{ selected, select }}
                      expanded={active === id}
                      toggle={(child) => {
                        if (active === id) open(undefined);
                        else {
                          workSelection.select(card.item.id);
                          open(card.item.id);
                          select(card.task?.id ?? child);
                        }
                      }}
                    />
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {inspection && (
        <PbiInspector
          key={inspection.item.id}
          {...inspection}
          visibleIds={props.items.map((item) => item.id)}
          reference={pbiCode(inspection.item.id)}
          editable={props.workspace.role !== "viewer"}
          planning={props.workspace}
          workspaceId={props.workspaceId}
          accountId={props.accountId}
          productId={props.productId}
          tree={props.tree}
          byProduct
          count={props.items.length}
        />
      )}
    </section>
  );
}
