import type { Specification, TaskDetail, TreeSnapshot } from "@/api/generated/types.gen";
import { stages } from "@/features/products/lib/execution";
import { useState, type ReactNode } from "react";
import { Goal, type GoalContext } from "./Goal";
import { sections } from "./DraftForms";
function Criteria({ draft, task }: { draft: Specification; task?: TaskDetail }) {
  const links = new Set(task?.criterion_ids);
  const entries = draft.criteria
    .map((criterion, index) => ({ ...criterion, number: index + 1 }))
    .filter((c) => !task || links.has(c.id));
  if (!entries.length) return null;
  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold">
        {task ? "Relevant criteria" : "Acceptance criteria"}
      </h3>
      <ul className="mt-2 space-y-2">
        {entries.map((c) => (
          <li
            className="flex items-start gap-3 rounded-lg bg-inset p-3 text-sm leading-relaxed"
            key={c.id}
          >
            <span className="shrink-0 rounded bg-badge px-2 py-0.5 font-medium text-link">
              AC{c.number}
            </span>
            <span className="whitespace-pre-wrap">{c.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SpecificationSummary({
  draft,
  task,
  compact = false,
  goal,
  children,
}: {
  draft: Specification;
  task?: TaskDetail;
  compact?: boolean;
  goal?: GoalContext;
  children?: ReactNode;
}) {
  const [editing, setEditing] = useState<Specification>();
  const fields = task
    ? [
        ["PBI goal", draft.goal],
        ["Intended change", task.change],
        ["Limits", task.limits],
      ]
    : sections
        .filter(([key]) => !compact || key === "goal" || (key === "rules" && draft.rules))
        .map(([key, label]) => [label, draft[key]]);
  return (
    <>
      <dl className="grid gap-4 text-sm">
        {goal && <Goal context={goal} draft={draft} editing={editing} setEditing={setEditing} />}
        {fields
          .filter(([label, value]) => (label === "Goal" ? !goal : value.trim()))
          .map(([label, value]) => (
            <div key={label}>
              <dt className="font-semibold">{label}</dt>
              <dd className="mt-1 whitespace-pre-wrap leading-relaxed text-foreground">
                {value || (label === "Goal" ? "No goal yet." : "—")}
              </dd>
            </div>
          ))}
      </dl>
      <Criteria draft={draft} task={task} />
      {(!goal || !editing) && children}
    </>
  );
}

export function TaskSummary({ draft, tree }: { draft: Specification; tree: TreeSnapshot }) {
  const statuses = new Map(tree.tasks?.map((task) => [task.id, task.stage]));
  return (
    <section className="mt-5 border-t border-divider pt-4 text-sm">
      <h3 className="font-semibold">Tasks · {draft.tasks.length}</h3>
      {draft.tasks.length === 0 && <p className="mt-2 text-muted">No tasks yet.</p>}
      <ul className="mt-2 space-y-3">
        {draft.tasks.map((task) => {
          const stage = statuses.get(task.id);
          return (
            <li key={task.id}>
              <div className="flex items-start justify-between gap-2">
                <span>{task.name}</span>
                {stage && <span className="metadata">{stages[stage]}</span>}
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {draft.criteria.map(
                  (criterion, index) =>
                    task.criterion_ids.includes(criterion.id) && (
                      <span key={criterion.id} className="rounded bg-badge px-1 text-xs text-link">
                        AC{index + 1}
                      </span>
                    ),
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
