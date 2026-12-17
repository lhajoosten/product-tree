import { ItemActions } from "./ItemActions";
import { SpecificationQuestion } from "./SpecificationQuestion";
import { DraftEditor } from "./DraftPanel";
import { InspectorPlanning } from "./InspectorPlanning";
import { useListOrigin } from "@/features/products/hooks/use-list-origin";
import { useSpecification } from "@/features/products/hooks/use-specification";
import { SpecificationSummary, TaskSummary } from "./SpecificationSummary";
import { estimateLabel } from "./Estimate";
import { actionButton } from "@/core/ui/controls";
import { IconButton } from "@/core/ui/IconButton";
import { stages } from "@/features/products/lib/execution";
import { X } from "@/core/icons";
import { useNavigate } from "@tanstack/react-router";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type {
  Specification,
  Draft,
  TreeSnapshot,
  WorkspaceSummary,
} from "@/api/generated/types.gen";

type Props = {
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
  onDismiss: () => void;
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

function Inspection(props: Props) {
  const { accountId, workspaceId, productId, item, tree, editable } = props;
  const [edit, setEdit] = useState<Edit>();
  const path = {
    workspace_id: workspaceId,
    product_id: productId,
    pbi_id: item.id,
  };
  const result = useSpecification(accountId, path);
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
      <SpecificationQuestion
        accountId={accountId}
        path={path}
        draft={result.data}
        reload={() => void result.refetch()}
      />
      <SpecificationSummary draft={result.data} compact />
      {editable && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <button
            className="rounded-md bg-badge px-3 py-2 font-semibold text-link hover:bg-hover"
            onClick={() => setEdit({ mode: "specification", draft: result.data })}
          >
            Edit specification
          </button>
          <button
            className="rounded-md border border-divider px-3 py-2 font-semibold hover:bg-hover"
            onClick={() => setEdit({ mode: "task", draft: result.data })}
          >
            Add task
          </button>
        </div>
      )}
      {editable && edit && (
        <InspectorEditor edit={edit} finish={() => setEdit(undefined)} props={props} />
      )}
      <TaskSummary draft={result.data} tree={tree} />
      <p className="mt-4 metadata">Revision {result.data.revision}</p>
    </>
  );
}

export function PbiInspector(props: Props) {
  const { item, tree, byProduct, position, count, onDismiss } = props;
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const { remember } = useListOrigin();
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useEffectEvent(onDismiss);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return undefined;
    // Keep the list interactive beside the panel, but trap focus when it covers the list.
    const narrow = window.matchMedia("(width < 48rem)");
    const present = () => {
      element.close();
      if (narrow.matches) element.showModal();
      else element.show();
      element
        .querySelector<HTMLButtonElement>('button[aria-label="Close details"]')
        ?.focus({ preventScroll: true });
    };
    function escape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !narrow.matches &&
        !document.querySelector("dialog:modal, :popover-open")
      )
        dismiss();
    }
    present();
    narrow.addEventListener("change", present);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      narrow.removeEventListener("change", present);
      element.close();
    };
  }, []);
  const feature = tree.features.find((f) => f.id === item.feature_id);
  const epic = tree.epics.find((e) => e.id === feature?.epic_id);
  const release = tree.releases.find((r) => r.id === item.release_id);
  const assignedSprint = tree.sprints?.find((plan) => plan.pbi_ids.includes(item.id));
  const itemKey = (byProduct ? "product" : (item.release_id ?? "unscheduled")) + "/pbi/" + item.id;
  function openFull() {
    remember(item.id, dialog.current?.closest("[data-product-content]")?.scrollTop ?? 0);

    void navigate({
      search: ({ sprint, planning, board }) => ({ sprint, planning, board }),
      hash: itemKey,
    });
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="inspected-title"
      onCancel={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
      className="fixed inset-y-0 right-0 left-auto z-30 m-0 h-dvh max-h-none w-full max-w-full overflow-y-auto overscroll-contain border-l border-divider bg-raised text-foreground shadow-2xl md:w-[min(36rem,48vw)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-divider bg-explorer px-5 py-3">
        <span className="text-sm font-semibold text-link wrap-anywhere">
          PBI details · {props.reference}
        </span>
        <div className="flex items-center gap-1">
          <ItemActions
            kind="pbi"
            name={item.name}
            itemKey={itemKey}
            openFull={openFull}
            leave={onDismiss}
          />
          <IconButton label="Close details" onPress={onDismiss}>
            <X aria-hidden="true" size="18" strokeWidth="1.7" />
          </IconButton>
        </div>
      </div>
      <div className="p-6 wrap-anywhere">
        <span className="rounded-md bg-badge px-2 py-1 text-xs font-medium text-link">
          {stages[item.stage ?? "draft"]}
        </span>
        <h2 id="inspected-title" className="mt-3 text-2xl font-semibold tracking-tight">
          {item.name}
        </h2>
        <div className="mt-5">
          <Inspection {...props} />
        </div>
        <dl className="my-6 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 border-y border-divider py-3 text-sm [&_dt]:text-muted [&_dd]:font-medium">
          <dt>Epic</dt>
          <dd>{epic?.name}</dd>
          <dt>Feature</dt>
          <dd>{feature?.name}</dd>
          <dt>Release</dt>
          <dd>{release?.name ?? "Unscheduled"}</dd>
          <dt>Sprint</dt>
          <dd>{assignedSprint?.name ?? "No sprint"}</dd>
          <dt>Estimate</dt>
          <dd>{item.estimate_minutes ? item.estimate_minutes + " min" : estimateLabel(item)}</dd>
          <dt>List position</dt>
          <dd>{position ? position + " of " + count : "Outside current filters"}</dd>
        </dl>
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
      <div className="sticky bottom-0 border-t border-divider bg-raised px-6 py-3">
        <button className={actionButton()} onClick={openFull}>
          Open full PBI <span aria-hidden="true">→</span>
        </button>
      </div>
    </dialog>
  );
}
