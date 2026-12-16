import { LoadingLayout } from "../LoadingPage";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { Specification, TaskDetail } from "../api/generated/types.gen";
import {
  readSpecification,
  saveSpecification,
  type DraftEdit,
  type DraftPath,
} from "../api/specification";
import {
  describeIdentityFailure,
  useIdentityAction,
  type IdentityFeedback,
} from "../identity/action";
import { ActionFeedback, secondaryClass } from "../identity/controls";
import { sections, SpecificationForm, TaskForm } from "./DraftForms";

type Props = { path: DraftPath; taskId?: string; editable: boolean };
type Result = { draft: Specification } | { error: IdentityFeedback };
type Mode = "read" | "specification" | "task";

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
          className={secondaryClass + " mt-5"}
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
              <button className={secondaryClass} onClick={() => edit("task")}>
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
  path,
  draft,
  mode,
  task,
  finish,
}: {
  path: DraftPath;
  draft: Specification;
  mode: Exclude<Mode, "read">;
  task?: TaskDetail;
  finish: (saved: Specification) => void;
}) {
  const action = useIdentityAction();
  const router = useRouter();
  function save(edit: DraftEdit) {
    void action.run(
      async () => {
        const updated = await saveSpecification(path, edit);
        finish(updated);
        if (edit.kind === "task") await router.invalidate({ sync: true });
      },
      "Could not save this draft. Review the current PBI before retrying.",
      { success: edit.kind === "task" ? "Task saved." : "Specification saved." },
    );
  }
  const form = { busy: action.busy, draft, save, cancel: () => finish(draft) };
  return (
    <>
      <fieldset className="min-w-0" disabled={action.busy}>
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

function DraftBody({ draft, taskId, path, editable }: { draft: Specification } & Props) {
  const [mode, setMode] = useState<Mode>("read");
  const [saved, setSaved] = useState(draft);
  const selected = saved.tasks.find((t) => t.id === taskId);
  if (taskId && !selected) return <p role="alert">This task is unavailable. Reload the tree.</p>;
  function finish(updated: Specification) {
    setSaved(updated);
    setMode("read");
  }
  const heading = selected ? "Task details" : mode === "task" ? "New task" : "Specification";
  return (
    <section data-layout="draft" className="mt-6 border-t border-[#d7e4dc] pt-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{heading}</h2>
        <span className="text-xs text-slate-600">Draft · Revision {saved.revision}</span>
      </div>
      {editable && mode !== "read" ? (
        <Editor path={path} draft={saved} task={selected} mode={mode} finish={finish} />
      ) : (
        <Overview draft={saved} task={selected} editable={editable} edit={setMode} />
      )}
    </section>
  );
}

export function DraftPanel({ path, taskId, editable }: Props) {
  const { workspace_id, product_id, pbi_id } = path;
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (result) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    void readSpecification({ workspace_id, product_id, pbi_id }, signal).then(
      (draft) => {
        if (!signal.aborted) setResult({ draft });
      },
      (error) => {
        if (!signal.aborted)
          setResult({ error: describeIdentityFailure(error, "Could not load the draft.") });
      },
    );
    return () => controller.abort();
  }, [workspace_id, product_id, pbi_id, result]);
  if (!result) return <LoadingLayout name="draft" message="Loading draft…" />;
  if ("error" in result)
    return (
      <div className="mt-4">
        <ActionFeedback feedback={result.error} />
        <button
          className={secondaryClass}
          onClick={() => {
            setResult(undefined);
          }}
        >
          Retry draft
        </button>
      </div>
    );
  return <DraftBody draft={result.draft} taskId={taskId} path={path} editable={editable} />;
}
