import { SpecificationQuestion } from "./SpecificationQuestion";
import { useSearch } from "@tanstack/react-router";
import { useCreateFocus } from "../hooks/use-create-focus";
import { SavedVersion } from "./SavedVersion";
import type { GoalContext } from "./Goal";
import { SpecificationSummary } from "./SpecificationSummary";
import { actionButton } from "@/core/ui/controls";
import { LoadingPanel } from "@/core/components/LoadingPage";
import { useState } from "react";
import { skipped } from "@/core/query/query";
import { useSpecification } from "@/features/products/hooks/use-specification";
import { useDraftSave } from "@/features/products/hooks/use-draft-save";
import type { Specification, TaskDetail } from "@/api/generated/types.gen";
import type { DraftEdit, DraftPath } from "@/api/specification";
import { describeIdentityFailure } from "@/features/identity/lib/feedback";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { SpecificationForm, TaskForm } from "./DraftForms";

type Props = {
  accountId: string;
  path: DraftPath;
  taskId?: string;
  goalEditable: boolean;
  editable: boolean;
};

type Mode = "specification" | "task";

function Overview({
  draft,
  task,
  editable,
  edit,
  goal,
}: {
  draft: Specification;
  task?: TaskDetail;
  editable: boolean;
  goal?: GoalContext;
  edit: (mode: Mode) => void;
}) {
  const add = useCreateFocus<HTMLButtonElement>("task");
  return (
    <SpecificationSummary draft={draft} task={task} goal={goal}>
      {editable && (
        <button
          className={actionButton({ tone: "secondary", className: "mt-5" })}
          onClick={() => edit(task ? "task" : "specification")}
        >
          {task ? "Edit task" : "Edit specification"}
        </button>
      )}
      {!task && (
        <>
          <div className="mt-6 flex items-center justify-between gap-2 border-t border-divider pt-5">
            <h2 className="section-title">Tasks</h2>
            {editable && (
              <button
                ref={add}
                className={actionButton({ tone: "secondary" })}
                onClick={() => edit("task")}
              >
                Add task
              </button>
            )}
          </div>
          {draft.tasks.length === 0 && (
            <p className="mt-2 text-sm text-muted">No tasks yet. This PBI can stand on its own.</p>
          )}
        </>
      )}
    </SpecificationSummary>
  );
}

export function DraftEditor({
  accountId,
  path,
  draft,
  mode,
  task,
  finish,
}: {
  accountId: string;
  path: DraftPath;
  draft: Specification;
  mode: Mode;
  task?: TaskDetail;
  finish: () => void;
}) {
  const action = useIdentityAction();
  const mutation = useDraftSave(accountId, path, mode === "task");
  function save(edit: DraftEdit) {
    return action.run(async () => {
      if ((await mutation.run(edit)) !== skipped) finish();
    }, "Could not save this draft. Review the current PBI before retrying.");
  }
  const form = { busy: action.busy || mutation.busy, draft, save, cancel: finish };
  return (
    <>
      <fieldset className="min-w-0" disabled={form.busy}>
        {mode === "specification" ? (
          <SpecificationForm {...form} />
        ) : (
          <TaskForm {...form} task={task} />
        )}
      </fieldset>
      {action.feedback && <ActionFeedback feedback={action.feedback} />}
      {action.feedback && !form.busy && (
        <SavedVersion accountId={accountId} path={path} taskId={task?.id} finish={finish} />
      )}
    </>
  );
}

function DraftBody({
  accountId,
  draft: latest,
  taskId,
  path,
  editable,
  reload,
  goal,
}: { goal?: GoalContext; draft: Specification; reload: () => void } & Props) {
  // An earlier save can settle after this editor opens. Keep field values and
  // their concurrency precondition bound to the same reviewed snapshot.
  const [editing, setEditing] = useState<{ mode: Mode; draft: Specification }>();
  const { create } = useSearch({ from: "/workspaces/$workspaceId_/products/$productId" });
  const [shortcut, resetOverview] = useState(0);
  const [previous, setPrevious] = useState(create);
  // Navigation reaches this point only after any dirty editor has allowed it.
  if (previous !== create) {
    setPrevious(create);
    if (create === "task") {
      setEditing(undefined);
      resetOverview(shortcut + 1);
    }
  }
  const draft = editing?.draft ?? latest;

  const selected = draft.tasks.find((t) => t.id === taskId);
  if (taskId && !selected) return <p role="alert">This task is unavailable. Reload the tree.</p>;
  function finish() {
    setEditing(undefined);
  }
  const heading = selected
    ? "Task details"
    : editing?.mode === "task"
      ? "New task"
      : "Specification";
  return (
    <section data-layout="draft" className="mt-6 border-t border-divider pt-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-title">{heading}</h2>
        <span className="metadata">Draft · Revision {draft.revision}</span>
      </div>
      {editable && editing ? (
        <DraftEditor
          accountId={accountId}
          path={path}
          draft={draft}
          task={selected}
          mode={editing.mode}
          finish={finish}
        />
      ) : (
        <>
          <SpecificationQuestion
            accountId={accountId}
            path={path}
            draft={draft}
            taskId={taskId}
            reload={reload}
          />
          <Overview
            key={shortcut}
            goal={goal}
            draft={draft}
            task={selected}
            editable={editable}
            edit={(mode) => setEditing({ mode, draft: latest })}
          />
        </>
      )}
    </section>
  );
}

export function DraftPanel(props: Props) {
  const result = useSpecification(props.accountId, props.path);
  if (result.isPending)
    return (
      <div className="mt-6">
        <LoadingPanel name="draft" message="Loading draft…" />
      </div>
    );
  if (result.isError)
    return (
      <div className="mt-4">
        <ActionFeedback
          feedback={describeIdentityFailure(result.error, "Could not load the draft.")}
        />
        <button
          className={actionButton({ tone: "secondary" })}
          onClick={() => void result.refetch()}
        >
          Retry draft
        </button>
      </div>
    );
  return (
    <DraftBody
      key={props.taskId}
      goal={
        props.editable && props.goalEditable && !props.taskId
          ? { accountId: props.accountId, path: props.path }
          : undefined
      }
      draft={result.data}
      reload={() => void result.refetch()}
      {...props}
    />
  );
}
