import { Link } from "@tanstack/react-router";
import { InspectorBlockers } from "./InspectorBlockers";
import { WorkEditing } from "../lib/work-editing";
import { canAddTask } from "../lib/work-edits";
import { itemScope } from "../lib/hierarchy";
import { ItemTitle } from "./Rename";
import { ItemActions } from "./ItemActions";
import { SpecificationQuestion } from "./SpecificationQuestion";
import { canEditGoal, type GoalContext } from "./Goal";
import { DraftEditor } from "./DraftPanel";
import { ResizableInspector } from "./ResizableInspector";
import { InspectorPlanning } from "./InspectorPlanning";
import { useInspectorNavigation } from "../hooks/use-inspector-navigation";
import { useSpecification } from "@/features/products/hooks/use-specification";
import { SpecificationSummary, TaskSummary } from "./SpecificationSummary";
import { DialogNotifications } from "@/core/components/Feedback";
import { Estimate, estimateLabel } from "./Estimate";
import { actionButton } from "@/core/ui/controls";
import { IconButton } from "@/core/ui/IconButton";
import { WorkStatus } from "./WorkStatus";
import { ExecutionActions } from "./ExecutionPanel";
import { ArrowUp, X } from "@/core/icons";
import { useLayoutEffect, useRef, useState } from "react";
import type {
  Specification,
  Draft,
  TreeSnapshot,
  WorkspaceSummary,
} from "@/api/generated/types.gen";

type Props = {
  visibleIds?: readonly string[];
  planning?: WorkspaceSummary;
  editable: boolean;
  reference: string;
  accountId: string;
  workspaceId: string;
  productId: string;
  item: Draft;
  tree: TreeSnapshot;
  byProduct: boolean;
  position: number;
  count: number;
  onDismiss: () => boolean;
  goalState: GoalContext["goalState"];
};

type Edit = { mode: "specification" | "task"; draft: Specification };

function InspectorEditor({
  edit,
  finish,
  props,
}: {
  edit: Edit;
  finish: () => void;
  props: Props;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const title = edit.mode === "task" ? "Add task" : "Edit specification";
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="m-auto w-[calc(100%-24px)] max-w-[42rem] rounded-xl border border-divider bg-raised p-5 text-foreground backdrop:bg-scrim sm:p-7"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (ref.current?.querySelector("fieldset:disabled")) return;
        if (window.confirm("Discard edits and return to the PBI?")) finish();
      }}
    >
      <h2 className="mb-5 text-xl font-semibold">{title}</h2>
      <DraftEditor
        accountId={props.accountId}
        path={{
          workspace_id: props.workspaceId,
          product_id: props.productId,
          pbi_id: props.item.id,
        }}
        mode={edit.mode}
        draft={edit.draft}
        finish={finish}
      />
    </dialog>
  );
}

function Inspection({ result, ...props }: Props & { result: ReturnType<typeof useSpecification> }) {
  const { accountId, workspaceId, productId, item, tree, editable } = props;
  const [edit, setEdit] = useState<Edit>();
  const path = {
    workspace_id: workspaceId,
    product_id: productId,
    pbi_id: item.id,
  };
  if (result.isPending) return <output>Loading specification…</output>;
  if (result.isError)
    return (
      <div role="alert" className="text-sm">
        <p>Could not load the specification.</p>
        <button
          className={actionButton({ tone: "secondary" })}
          onClick={() => void result.refetch()}
        >
          Retry specification
        </button>
      </div>
    );
  return (
    <>
      <SpecificationSummary
        key={item.id}
        draft={result.data}
        compact
        goal={
          editable && canEditGoal(tree, item.id)
            ? { accountId, path, goalState: props.goalState }
            : undefined
        }
      >
        {editable && canEditGoal(tree, item.id) && (
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
            <button
              className="rounded-md bg-badge px-3 py-2 font-semibold text-link hover:bg-hover"
              onClick={() => setEdit({ mode: "specification", draft: result.data })}
            >
              Edit specification
            </button>
          </div>
        )}
        {editable && edit && (
          <InspectorEditor edit={edit} finish={() => setEdit(undefined)} props={props} />
        )}
        <TaskSummary
          draft={result.data}
          tree={tree}
          scope={itemScope(props.byProduct, item.release_id)}
          dismiss={props.onDismiss}
          add={
            editable && canAddTask(item)
              ? () => setEdit({ mode: "task", draft: result.data })
              : undefined
          }
        />
      </SpecificationSummary>
      <p className="my-4 metadata">Revision {result.data.revision}</p>
      <SpecificationQuestion
        accountId={accountId}
        path={path}
        draft={result.data}
        reload={() => void result.refetch()}
      />
    </>
  );
}

export function PbiInspector(props: Props) {
  const [editing, setEditing] = useState(false);
  const { item, tree, onDismiss } = props;
  const feature = tree.features.find((f) => f.id === item.feature_id);
  const epic = tree.epics.find((e) => e.id === feature?.epic_id);
  const { dialog, itemKey, openFull } = useInspectorNavigation(props);
  const path = { workspace_id: props.workspaceId, product_id: props.productId, pbi_id: item.id };
  const result = useSpecification(props.accountId, path);
  return (
    <ResizableInspector ref={dialog} onDismiss={onDismiss}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-divider bg-explorer px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="identifier text-muted wrap-anywhere">
            <span className="sr-only">PBI details · </span>
            {props.reference}
          </span>
          <WorkStatus stage={item.stage ?? "draft"} />
        </div>
        <div className="flex items-center gap-1">
          <ItemActions
            id={item.id}
            kind="pbi"
            name={item.name}
            itemKey={itemKey}
            visibleIds={props.visibleIds}
            openFull={openFull}
            leave={onDismiss}
          />
          <IconButton label="Close details" onPress={onDismiss}>
            <X aria-hidden="true" size="18" strokeWidth="1.7" />
          </IconButton>
        </div>
      </div>
      <div className="p-4 sm:p-6 wrap-anywhere">
        <h2 id="inspected-title" className="text-2xl font-semibold tracking-tight">
          <ItemTitle item={{ ...item, kind: "pbi" }} />
        </h2>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex flex-wrap gap-1 text-muted">
            <span>{epic?.name}</span>
            <span aria-hidden="true">›</span>
            <span>{feature?.name}</span>
          </div>
          <button className="min-h-9 font-semibold text-link hover:underline" onClick={openFull}>
            Open full PBI <ArrowUp className="inline rotate-45" aria-hidden="true" size={16} />
          </button>
        </div>
        <InspectorBlockers tree={tree} pbiId={item.id} />
        <div className="mt-2 text-sm [&>div]:mt-0">
          <ExecutionActions
            editing={editing}
            compact={{
              editable: props.editable,
              revision: result.isSuccess ? result.data.revision : undefined,
              refreshing: result.isFetching,
              reload: () => void result.refetch(),
            }}
            accountId={props.accountId}
            tree={tree}
            path={path}
          />
        </div>
        <div className="mt-5">
          <WorkEditing value={setEditing}>
            <Inspection {...props} result={result} />
          </WorkEditing>
        </div>
        <InspectorFacts {...props} />
        {props.planning && (
          <InspectorPlanning
            accountId={props.accountId}
            productId={props.productId}
            item={item}
            tree={tree}
            workspace={props.planning}
          />
        )}
      </div>
      <DialogNotifications />
    </ResizableInspector>
  );
}

function InspectorFacts(props: Props) {
  const { item, tree, position, count } = props;
  const release = tree.releases.find((r) => r.id === item.release_id);
  const assignedSprint = tree.sprints?.find((plan) => plan.pbi_ids.includes(item.id));
  return (
    <dl className="my-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl bg-inset p-4 text-sm [&_dt]:text-muted [&_dd]:text-right [&_dd]:font-medium">
      <dt>Release</dt>
      <dd>
        {release ? (
          <Link
            from="/workspaces/$workspaceId/products/$productId"
            search={({ sprint, planning, board }) => ({
              view: "releases",
              sprint,
              planning,
              board,
            })}
            hash={release.id}
            aria-label={"Review release readiness for " + release.name}
            className="text-link underline underline-offset-2"
          >
            {release.name}
          </Link>
        ) : (
          "Unscheduled"
        )}
      </dd>
      <dt>Sprint</dt>
      <dd>{assignedSprint?.name ?? "No sprint"}</dd>
      <dt>Estimate</dt>
      <dd className="min-w-0">
        {props.planning ? (
          <Estimate
            compact
            key={item.id}
            accountId={props.accountId}
            productId={props.productId}
            item={item}
            workspace={props.planning}
          />
        ) : item.estimate_minutes ? (
          item.estimate_minutes + " min"
        ) : (
          estimateLabel(item)
        )}
      </dd>
      <dt>List position</dt>
      <dd>{position ? position + " of " + count : "Outside current filters"}</dd>
    </dl>
  );
}
