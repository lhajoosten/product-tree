import { actionButton } from "@/core/ui/controls";
import { LoadingLayout } from "@/core/components/LoadingPage";
import { useState } from "react";
import { skipped } from "@/core/query/query";
import { useSpecification } from "@/features/products/hooks/use-specification";
import { useDraftSave } from "@/features/products/hooks/use-draft-save";
import type { Specification, TaskDetail } from "@/api/generated/types.gen";
import type { DraftEdit, DraftPath } from "@/api/specification";
import { describeIdentityFailure } from "@/features/identity/lib/feedback";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { ActionFeedback } from "@/features/identity/components/controls";
import { sections, SpecificationForm, TaskForm } from "./DraftForms";

type Props = { accountId: string; path: DraftPath; taskId?: string; editable: boolean };

type Mode = "specification" | "task";

function Criteria({ draft, task }: { draft: Specification; task?: TaskDetail }) {
  const links = new Set(task?.criterion_ids);
  const entries = draft.criteria
    .map((criterion, index) => ({ ...criterion, number: index + 1 }))
    .filter((c) => !task || links.has(c.id));
  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold">
        {task ? "Relevant criteria" : "Acceptance criteria"}
      </h3>
      {entries.length === 0 && (
        <p className="mt-2 text-sm text-slate-600">
          {task ? "No criteria linked." : "No criteria yet."}
        </p>
      )}
      <ul className="mt-2 space-y-2">
        {entries.map((c) => (
          <li className="flex items-start gap-3 text-sm" key={c.id}>
            <span className="rounded bg-[#e8f3ec] px-2 py-0.5 font-medium text-teal-900">
              AC{c.number}
            </span>
            <span className="whitespace-pre-wrap">{c.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Summary({ draft, task }: { draft: Specification; task?: TaskDetail }) {
  const fields = task
    ? [
        ["PBI goal", draft.goal],
        ["Intended change", task.change],
        ["Limits", task.limits],
      ]
    : sections.map(([key, label]) => [label, draft[key]]);
  return (
    <>
      <dl className="grid gap-4 text-sm">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="font-semibold">{label}</dt>
            <dd className="mt-1 whitespace-pre-wrap text-slate-600">{value || "—"}</dd>
          </div>
        ))}
      </dl>
      <Criteria draft={draft} task={task} />
    </>
  );
}

function Overview({
  draft,
  task,
  editable,
  edit,
}: {
  draft: Specification;
  task?: TaskDetail;
  editable: boolean;
  edit: (mode: Mode) => void;
}) {
  return (
    <>
      <Summary draft={draft} task={task} />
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
          <div className="mt-6 flex items-center justify-between gap-2 border-t border-[#d7e4dc] pt-5">
            <h2 className="text-lg font-semibold">Tasks</h2>
            {editable && (
              <button className={actionButton({ tone: "secondary" })} onClick={() => edit("task")}>
                Add task
              </button>
            )}
          </div>
          {draft.tasks.length === 0 && (
            <p className="mt-2 text-sm text-slate-600">
              No tasks yet. This PBI can stand on its own.
            </p>
          )}
        </>
      )}
    </>
  );
}

function Editor({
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
    </>
  );
}

function DraftBody({
  accountId,
  draft: latest,
  taskId,
  path,
  editable,
}: { draft: Specification } & Props) {
  // An earlier save can settle after this editor opens. Keep field values and
  // their concurrency precondition bound to the same reviewed snapshot.
  const [editing, setEditing] = useState<{ mode: Mode; draft: Specification }>();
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
    <section data-layout="draft" className="mt-6 border-t border-[#d7e4dc] pt-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{heading}</h2>
        <span className="text-xs text-slate-600">Draft · Revision {draft.revision}</span>
      </div>
      {editable && editing ? (
        <Editor
          accountId={accountId}
          path={path}
          draft={draft}
          task={selected}
          mode={editing.mode}
          finish={finish}
        />
      ) : (
        <Overview
          draft={draft}
          task={selected}
          editable={editable}
          edit={(mode) => setEditing({ mode, draft: latest })}
        />
      )}
    </section>
  );
}

export function DraftPanel(props: Props) {
  const result = useSpecification(props.accountId, props.path);
  if (result.isPending)
    return (
      <div className="mt-6">
        <LoadingLayout name="draft" message="Loading draft…" />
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
  return <DraftBody key={props.taskId} draft={result.data} {...props} />;
}
