import { VersionHistory } from "./VersionHistory";
import { useWorkEditor } from "../hooks/use-work-editor";
import { SpecificationQuestion } from "./SpecificationQuestion";
import { useDraftEditor, type Mode } from "../hooks/use-draft-editor";
import { useCreateFocus } from "../hooks/use-create-focus";
import { DeliveryEvidence } from "./DeliveryEvidence";
import { SavedVersion } from "./SavedVersion";
import type { GoalContext } from "./Goal";
import { SpecificationSummary } from "./SpecificationSummary";
import { actionButton } from "@/core/ui/controls";
import { LoadingPanel } from "@/core/components/LoadingPage";
import type { ReactNode } from "react";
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
  canAddTask: boolean;
  isDraft: boolean;
  children?: (draft: Specification) => ReactNode;
  editable: boolean;
};

function Overview({
  draft,
  task,
  editable,
  canAddTask,
  children,
  edit,
  goal,
}: {
  draft: Specification;
  task?: TaskDetail;
  editable: boolean;
  goal?: GoalContext;
  children?: (draft: Specification) => ReactNode;
  canAddTask: boolean;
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
            {canAddTask && (
              <button
                ref={add}
                className={actionButton({ tone: "secondary" })}
                onClick={() => edit("task")}
              >
                Add task
              </button>
            )}
          </div>
          {children?.(draft)}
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
  useWorkEditor();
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

function DraftHeader({
  task,
  mode,
  revision,
  children,
  isDraft,
}: {
  task?: TaskDetail;
  mode?: Mode;
  revision: number;
  children?: ReactNode;
  isDraft: boolean;
}) {
  const heading = task ? "Task details" : mode === "task" ? "New task" : "Specification";
  const label = mode ? "Editing" : isDraft ? "Draft" : "Saved";
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <h2 className="section-title">{heading}</h2>
      <div className="flex flex-wrap items-center gap-3">
        <span className="metadata">
          {label} · Revision {revision}
        </span>
        {children}
      </div>
    </div>
  );
}

function DraftBody({
  accountId,
  draft: latest,
  canAddTask,
  isDraft,
  children,
  taskId,
  path,
  editable,
  reload,
  goal,
}: { goal?: GoalContext; draft: Specification; reload: () => void } & Props) {
  const { active, draft, shortcut, edit, finish } = useDraftEditor(
    latest,
    editable,
    canAddTask,
    taskId,
  );
  const selected = draft.tasks.find((t) => t.id === taskId);
  if (taskId && !selected) return <p role="alert">This task is unavailable. Reload the tree.</p>;

  return (
    <section data-layout="draft" className="mt-6 border-t border-divider pt-5">
      <DraftHeader task={selected} mode={active?.mode} revision={draft.revision} isDraft={isDraft}>
        {!active && <VersionHistory accountId={accountId} path={path} draft={latest} />}
      </DraftHeader>
      {active ? (
        <DraftEditor
          accountId={accountId}
          path={path}
          draft={draft}
          task={selected}
          mode={active.mode}
          finish={finish}
        />
      ) : (
        <>
          <Overview
            key={shortcut}
            canAddTask={canAddTask}
            goal={goal}
            draft={draft}
            task={selected}
            editable={editable}
            edit={edit}
          >
            {children}
          </Overview>
          {!taskId && <DeliveryEvidence accountId={accountId} path={path} draft={latest} />}
          <SpecificationQuestion
            accountId={accountId}
            path={path}
            draft={draft}
            taskId={taskId}
            reload={reload}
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
        props.editable && !props.taskId
          ? { accountId: props.accountId, path: props.path }
          : undefined
      }
      draft={result.data}
      reload={() => void result.refetch()}
      {...props}
    />
  );
}
