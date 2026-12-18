import { useNavigate } from "@tanstack/react-router";
import type { Specification, TaskDetail, TreeSnapshot } from "@/api/generated/types.gen";
import { Glyph, Plus } from "@/core/icons";
import { workReferences } from "../lib/work-reference";
import { ItemActions } from "./ItemActions";
import { WorkStatus } from "./WorkStatus";
import { useState, type ReactNode } from "react";
import { Goal, type GoalContext } from "./Goal";
import { sections } from "./DraftForms";
function coverageCounts(tasks: TaskDetail[]) {
  const counts = new Map<string, number>();
  for (const task of tasks)
    for (const id of task.criterion_ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
function coverageLabel(count = 0) {
  if (!count) return "No linked task";
  return count === 1 ? "1 linked task" : count + " linked tasks";
}

function Criteria({
  draft,
  task,
  compact,
}: {
  draft: Specification;
  task?: TaskDetail;
  compact: boolean;
}) {
  const counts = coverageCounts(draft.tasks);
  const showCoverage = !compact && !task && draft.tasks.length > 0;
  const links = new Set(task?.criterion_ids);
  const entries = draft.criteria
    .map((criterion, index) => ({ ...criterion, number: index + 1 }))
    .filter((c) => !task || links.has(c.id));
  if (!entries.length)
    return (
      <p className="mt-4 text-sm text-muted">
        {task ? "No criteria linked" : "No acceptance criteria yet."}
      </p>
    );
  return (
    <div className="mt-5">
      <h3 className="text-base font-semibold">
        {task ? "Relevant criteria" : "Acceptance criteria"}
      </h3>
      <ul className="mt-2 space-y-2">
        {entries.map((c) => (
          <li className="flex items-start gap-2 py-0.5 text-sm leading-relaxed" key={c.id}>
            <span className="shrink-0 rounded bg-badge px-1.5 text-xs leading-6 font-medium text-link">
              AC{c.number}
            </span>
            <div className="min-w-0 flex-1">
              <span className="whitespace-pre-wrap wrap-anywhere">{c.text}</span>
              {showCoverage && (
                <p className="text-xs text-muted">{coverageLabel(counts.get(c.id))}</p>
              )}
            </div>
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
        ["PBI goal", draft.goal || "No goal yet."],
        ["Intended change", task.change || "No change described."],
        ["Limits", task.limits || "No limits specified."],
      ]
    : sections
        .filter(([key]) => key === "goal" || (compact && key === "rules" && draft.rules))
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
      <Criteria draft={draft} task={task} compact={compact} />
      {(!goal || !editing) && children}
      {!compact && !task && <SpecificationContext draft={draft} />}
    </>
  );
}

function SpecificationContext({ draft }: { draft: Specification }) {
  const extra = sections.filter(([key]) => key !== "goal" && draft[key].trim());
  if (!extra.length) return null;
  return (
    <section className="mt-6 border-t border-divider pt-4">
      <h3 className="text-base font-semibold">Supporting details</h3>
      <dl className="mt-3 grid gap-3 text-sm">
        {extra.map(([field, label]) => (
          <div key={field}>
            <dt className="font-semibold">{label}</dt>
            <dd className="mt-1 whitespace-pre-wrap wrap-anywhere text-muted">{draft[field]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Tasks = {
  draft: Specification;
  tree: TreeSnapshot;
  scope: string;
  add?: () => void;
  dismiss: () => boolean;
};

export function TaskSummary({ draft, tree, scope, add, dismiss }: Tasks) {
  const navigate = useNavigate({ from: "/workspaces/$workspaceId/products/$productId" });
  const blocked = new Set(tree.blockers?.filter((b) => !b.resolved_at).map((b) => b.task_id));
  const tasks = new Map(tree.tasks?.map((task) => [task.id, task]));
  const reference = workReferences(tree.tasks ?? draft.tasks, "T");
  const completed = draft.tasks.filter((task) => tasks.get(task.id)?.stage === "completed").length;
  return (
    <section className="mt-4 border-t border-divider pt-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Tasks · {draft.tasks.length}</h3>
          {draft.tasks.length > 0 && (
            <span className="text-xs text-muted">
              {completed} of {draft.tasks.length} complete
            </span>
          )}
        </div>
        {add && (
          <button
            className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 font-semibold text-link hover:bg-hover"
            onClick={add}
          >
            <Plus size={16} aria-hidden="true" />
            Add task
          </button>
        )}
      </div>
      {draft.tasks.length === 0 && <p className="mt-2 text-muted">No tasks yet.</p>}
      <ul className="@container divide-y divide-divider">
        {draft.tasks.map((task) => {
          const item = tasks.get(task.id);
          return (
            <li
              key={task.id}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-3 @min-[19rem]:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
            >
              <span className="text-muted">
                <Glyph icon="task" />
              </span>
              <div>
                <span className="font-semibold wrap-anywhere">{task.name}</span>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="identifier text-muted" title={task.id}>
                    {reference(task.id)}
                  </span>
                  {blocked.has(task.id) && (
                    <button
                      aria-label={"Open blocked task " + task.name}
                      className="min-h-9 font-semibold text-warning hover:underline"
                      onClick={() => {
                        if (dismiss())
                          void navigate({
                            hash: scope + "/task/" + task.id,
                            search: ({ sprint, planning, board }) => ({ sprint, planning, board }),
                          });
                      }}
                    >
                      Blocked
                    </button>
                  )}
                  {draft.criteria.map(
                    (criterion, index) =>
                      task.criterion_ids.includes(criterion.id) && (
                        <span
                          key={criterion.id}
                          title={criterion.text}
                          className="rounded bg-badge px-1 text-xs text-link"
                        >
                          AC{index + 1}
                        </span>
                      ),
                  )}
                </div>
              </div>
              <div className="col-start-2 row-start-2 @min-[19rem]:col-start-3 @min-[19rem]:row-start-1">
                {item?.stage && <WorkStatus stage={item.stage} />}
              </div>
              {item && (
                <div className="col-start-3 row-start-1 @min-[19rem]:col-start-4">
                  <ItemActions
                    kind="task"
                    name={task.name}
                    id={task.id}
                    itemKey={scope + "/task/" + task.id}
                    leave={dismiss}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
